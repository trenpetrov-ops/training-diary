const fs = require('fs');
const path = require('path');

const CALLBACK_SCHEME = 'App';
const IOS_DEPLOYMENT_TARGET = '15.5';
const root = path.join(__dirname, '..');
const infoPlistPath = path.join(root, 'ios', 'App', 'App', 'Info.plist');
const appDelegatePath = path.join(root, 'ios', 'App', 'App', 'AppDelegate.swift');
const mainStoryboardPath = path.join(root, 'ios', 'App', 'App', 'Base.lproj', 'Main.storyboard');
const podfilePath = path.join(root, 'ios', 'App', 'Podfile');
const xcodeProjectPath = path.join(root, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');
const IOS_PRIVACY_MESSAGES = {
  NSCameraUsageDescription: 'Камера используется для фото и видео в тренировках и приемах пищи.',
  NSPhotoLibraryUsageDescription: 'Доступ к фото нужен, чтобы выбирать изображения и видео для тренировок и приемов пищи.',
  NSMicrophoneUsageDescription: 'Микрофон используется при записи видео в тренировках.'
};
const PROVISIONING_PLUGIN_MARKER_START = '// [TrainingDiaryProvisioningProfile:start]';
const PROVISIONING_PLUGIN_MARKER_END = '// [TrainingDiaryProvisioningProfile:end]';
const DEFAULT_BRIDGE_VIEW_CONTROLLER_CLASS = 'CAPBridgeViewController';

function ensureCustomUrlScheme(plistContent, scheme) {
  const escapedScheme = scheme.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const schemeRegex = new RegExp(`<string>${escapedScheme}</string>`, 'i');
  if (schemeRegex.test(plistContent)) {
    return { changed: false, content: plistContent };
  }

  if (plistContent.includes('<key>CFBundleURLTypes</key>')) {
    const urlSchemesArrayRegex =
      /(<key>CFBundleURLTypes<\/key>\s*<array>\s*<dict>[\s\S]*?<key>CFBundleURLSchemes<\/key>\s*<array>)([\s\S]*?)(\s*<\/array>)/i;

    if (urlSchemesArrayRegex.test(plistContent)) {
      return {
        changed: true,
        content: plistContent.replace(
          urlSchemesArrayRegex,
          `$1$2\n\t\t\t\t<string>${scheme}</string>$3`
        )
      };
    }
  }

  const urlTypesBlock = `
\t<key>CFBundleURLTypes</key>
\t<array>
\t\t<dict>
\t\t\t<key>CFBundleTypeRole</key>
\t\t\t<string>Editor</string>
\t\t\t<key>CFBundleURLName</key>
\t\t\t<string>com.trenpetrov.trainingdiary.shortcuts</string>
\t\t\t<key>CFBundleURLSchemes</key>
\t\t\t<array>
\t\t\t\t<string>${scheme}</string>
\t\t\t</array>
\t\t</dict>
\t</array>
`;

  const closingDictTag = '\n</dict>\n</plist>';
  if (!plistContent.includes(closingDictTag)) {
    throw new Error('Could not find the closing </dict></plist> sequence in Info.plist.');
  }

  return {
    changed: true,
    content: plistContent.replace(closingDictTag, `${urlTypesBlock}${closingDictTag}`)
  };
}

function ensurePlistStringValue(plistContent, key, value) {
  const keyRegex = new RegExp(`(<key>${key}<\\/key>\\s*<string>)([^<]*)(<\\/string>)`, 'i');
  if (keyRegex.test(plistContent)) {
    return {
      changed: !new RegExp(`(<key>${key}<\\/key>\\s*<string>${value}<\\/string>)`, 'i').test(plistContent),
      content: plistContent.replace(keyRegex, `$1${value}$3`)
    };
  }

  const insertion = `\n\t<key>${key}</key>\n\t<string>${value}</string>`;
  const closingDictTag = '\n</dict>\n</plist>';
  if (!plistContent.includes(closingDictTag)) {
    throw new Error(`Could not find the closing </dict></plist> sequence while inserting ${key}.`);
  }

  return {
    changed: true,
    content: plistContent.replace(closingDictTag, `${insertion}${closingDictTag}`)
  };
}

function ensurePlistBoolValue(plistContent, key, boolValue) {
  const valueTag = boolValue ? '<true/>' : '<false/>';
  const keyRegex = new RegExp(`(<key>${key}<\\/key>\\s*)(<true\\/>|<false\\/>)`, 'i');
  if (keyRegex.test(plistContent)) {
    return {
      changed: !new RegExp(`(<key>${key}<\\/key>\\s*${valueTag})`, 'i').test(plistContent),
      content: plistContent.replace(keyRegex, `$1${valueTag}`)
    };
  }

  const insertion = `\n\t<key>${key}</key>\n\t${valueTag}`;
  const closingDictTag = '\n</dict>\n</plist>';
  if (!plistContent.includes(closingDictTag)) {
    throw new Error(`Could not find the closing </dict></plist> sequence while inserting ${key}.`);
  }

  return {
    changed: true,
    content: plistContent.replace(closingDictTag, `${insertion}${closingDictTag}`)
  };
}

function ensurePlistArrayValue(plistContent, key, values) {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const keyRegex = new RegExp(
    `(<key>${escapedKey}<\\/key>\\s*<array>)([\\s\\S]*?)(\\s*<\\/array>)`,
    'i'
  );
  const normalizedEntries = values.map((value) => `\n\t\t<string>${value}</string>`).join('');

  if (keyRegex.test(plistContent)) {
    const nextContent = plistContent.replace(keyRegex, `$1${normalizedEntries}\n\t$3`);
    return {
      changed: nextContent !== plistContent,
      content: nextContent
    };
  }

  const insertion = `\n\t<key>${key}</key>\n\t<array>${normalizedEntries}\n\t</array>`;
  const closingDictTag = '\n</dict>\n</plist>';
  if (!plistContent.includes(closingDictTag)) {
    throw new Error(`Could not find the closing </dict></plist> sequence while inserting ${key}.`);
  }

  return {
    changed: true,
    content: plistContent.replace(closingDictTag, `${insertion}${closingDictTag}`)
  };
}

function ensurePodfileDeploymentTarget(podfileContent, target) {
  const platformRegex = /^(\s*)platform\s+:ios,\s*['"][^'"]+['"]/m;
  const nextPlatform = `platform :ios, '${target}'`;

  if (platformRegex.test(podfileContent)) {
    const nextContent = podfileContent.replace(platformRegex, `$1${nextPlatform}`);
    return {
      changed: nextContent !== podfileContent,
      content: nextContent
    };
  }

  return {
    changed: true,
    content: `${nextPlatform}\n\n${podfileContent}`
  };
}

function ensureXcodeDeploymentTarget(projectContent, target) {
  const deploymentRegex = /IPHONEOS_DEPLOYMENT_TARGET = [^;]+;/g;
  if (!deploymentRegex.test(projectContent)) {
    return { changed: false, content: projectContent };
  }

  const nextContent = projectContent.replace(
    /IPHONEOS_DEPLOYMENT_TARGET = [^;]+;/g,
    `IPHONEOS_DEPLOYMENT_TARGET = ${target};`
  );

  return {
    changed: nextContent !== projectContent,
    content: nextContent
  };
}

function ensureIosDeploymentTarget(target) {
  let changed = false;

  if (fs.existsSync(podfilePath)) {
    const original = fs.readFileSync(podfilePath, 'utf8');
    const result = ensurePodfileDeploymentTarget(original, target);
    if (result.changed) {
      fs.writeFileSync(podfilePath, result.content, 'utf8');
      changed = true;
    }
  } else {
    console.log(`[configure-capacitor-ios] skipped Podfile deployment target patch: ${podfilePath} not found`);
  }

  if (fs.existsSync(xcodeProjectPath)) {
    const original = fs.readFileSync(xcodeProjectPath, 'utf8');
    const result = ensureXcodeDeploymentTarget(original, target);
    if (result.changed) {
      fs.writeFileSync(xcodeProjectPath, result.content, 'utf8');
      changed = true;
    }
  } else {
    console.log(`[configure-capacitor-ios] skipped Xcode deployment target patch: ${xcodeProjectPath} not found`);
  }

  return { changed };
}

function removeMarkedSwiftBlock(swiftContent) {
  if (
    !swiftContent.includes(PROVISIONING_PLUGIN_MARKER_START) ||
    !swiftContent.includes(PROVISIONING_PLUGIN_MARKER_END)
  ) {
    return { changed: false, content: swiftContent };
  }

  const regex = new RegExp(
    `\\n?${PROVISIONING_PLUGIN_MARKER_START}[\\s\\S]*?${PROVISIONING_PLUGIN_MARKER_END}\\n?`,
    'm'
  );
  return {
    changed: regex.test(swiftContent),
    content: swiftContent.replace(regex, '\n').replace(/\n{3,}/g, '\n\n')
  };
}

function ensureStoryboardViewControllerClass(storyboardContent, className) {
  const currentClassRegex = new RegExp(
    `customClass="(?:CAPBridgeViewController|TrialAwareViewController)"`
  );
  if (!currentClassRegex.test(storyboardContent)) {
    return { changed: false, content: storyboardContent };
  }

  const nextContent = storyboardContent.replace(currentClassRegex, `customClass="${className}"`);
  return {
    changed: nextContent !== storyboardContent,
    content: nextContent
  };
}

function ensureSwiftDisablesShakeToUndo(swiftContent) {
  if (/applicationSupportsShakeToEdit\s*=\s*false/.test(swiftContent)) {
    return { changed: false, content: swiftContent };
  }

  const launchRegex =
    /(func application\(_ application: UIApplication,\s*didFinishLaunchingWithOptions launchOptions: \[UIApplication\.LaunchOptionsKey: Any\]\?\) -> Bool \{\r?\n)/;

  if (!launchRegex.test(swiftContent)) {
    console.log('[configure-capacitor-ios] skipped shake-to-undo patch: didFinishLaunchingWithOptions not found');
    return { changed: false, content: swiftContent };
  }

  const insertion =
    '        // Prevent the native iOS "Undo Typing" alert from appearing after shake gestures.\n' +
    '        application.applicationSupportsShakeToEdit = false\n\n';

  return {
    changed: true,
    content: swiftContent.replace(launchRegex, `$1${insertion}`)
  };
}

function main() {
  const deploymentTargetResult = ensureIosDeploymentTarget(IOS_DEPLOYMENT_TARGET);

  if (!fs.existsSync(infoPlistPath)) {
    console.log(`[configure-capacitor-ios] skipped: ${infoPlistPath} not found`);
    return;
  }

  const original = fs.readFileSync(infoPlistPath, 'utf8');
  let content = original;
  let plistChanged = false;

  const schemeResult = ensureCustomUrlScheme(content, CALLBACK_SCHEME);
  content = schemeResult.content;
  plistChanged = plistChanged || schemeResult.changed;

  const controllerAppearanceResult = ensurePlistBoolValue(
    content,
    'UIViewControllerBasedStatusBarAppearance',
    true
  );
  content = controllerAppearanceResult.content;
  plistChanged = plistChanged || controllerAppearanceResult.changed;

  const styleResult = ensurePlistStringValue(content, 'UIStatusBarStyle', 'UIStatusBarStyleDarkContent');
  content = styleResult.content;
  plistChanged = plistChanged || styleResult.changed;

  for (const [key, value] of Object.entries(IOS_PRIVACY_MESSAGES)) {
    const result = ensurePlistStringValue(content, key, value);
    content = result.content;
    plistChanged = plistChanged || result.changed;
  }

  const portraitOrientations = ['UIInterfaceOrientationPortrait'];
  const phoneOrientationsResult = ensurePlistArrayValue(
    content,
    'UISupportedInterfaceOrientations',
    portraitOrientations
  );
  content = phoneOrientationsResult.content;
  plistChanged = plistChanged || phoneOrientationsResult.changed;

  const ipadOrientationsResult = ensurePlistArrayValue(
    content,
    'UISupportedInterfaceOrientations~ipad',
    portraitOrientations
  );
  content = ipadOrientationsResult.content;
  plistChanged = plistChanged || ipadOrientationsResult.changed;

  if (plistChanged) {
    fs.writeFileSync(infoPlistPath, content, 'utf8');
  }

  let swiftChanged = false;
  if (fs.existsSync(appDelegatePath)) {
    let swiftContent = fs.readFileSync(appDelegatePath, 'utf8');

    const blockResult = removeMarkedSwiftBlock(swiftContent);
    swiftContent = blockResult.content;
    swiftChanged = swiftChanged || blockResult.changed;

    const shakeUndoResult = ensureSwiftDisablesShakeToUndo(swiftContent);
    swiftContent = shakeUndoResult.content;
    swiftChanged = swiftChanged || shakeUndoResult.changed;

    if (swiftChanged) {
      fs.writeFileSync(appDelegatePath, swiftContent, 'utf8');
    }
  } else {
    console.log(`[configure-capacitor-ios] skipped AppDelegate patch: ${appDelegatePath} not found`);
  }

  let storyboardChanged = false;
  if (fs.existsSync(mainStoryboardPath)) {
    const storyboardOriginal = fs.readFileSync(mainStoryboardPath, 'utf8');
    const storyboardResult = ensureStoryboardViewControllerClass(
      storyboardOriginal,
      DEFAULT_BRIDGE_VIEW_CONTROLLER_CLASS
    );
    storyboardChanged = storyboardResult.changed;
    if (storyboardChanged) {
      fs.writeFileSync(mainStoryboardPath, storyboardResult.content, 'utf8');
    }
  } else {
    console.log(`[configure-capacitor-ios] skipped storyboard patch: ${mainStoryboardPath} not found`);
  }

  if (!plistChanged && !swiftChanged && !storyboardChanged && !deploymentTargetResult.changed) {
    console.log(
      `[configure-capacitor-ios] already configured with URL scheme "${CALLBACK_SCHEME}", iOS ${IOS_DEPLOYMENT_TARGET}+ deployment target, portrait-only orientations, dark-content status bar defaults, iOS privacy usage descriptions, shake-to-undo disabled, and without the provisioning profile bridge`
    );
    return;
  }

  console.log(
    `[configure-capacitor-ios] updated iOS configuration (deploymentTarget=${deploymentTargetResult.changed}, plist=${plistChanged}, appDelegate=${swiftChanged}, storyboard=${storyboardChanged})`
  );
}

main();

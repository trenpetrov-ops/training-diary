const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CALLBACK_SCHEME = 'App';
const IOS_DEPLOYMENT_TARGET = '15.5';
const root = path.join(__dirname, '..');
const infoPlistPath = path.join(root, 'ios', 'App', 'App', 'Info.plist');
const appDelegatePath = path.join(root, 'ios', 'App', 'App', 'AppDelegate.swift');
const mainStoryboardPath = path.join(root, 'ios', 'App', 'App', 'Base.lproj', 'Main.storyboard');
const podfilePath = path.join(root, 'ios', 'App', 'Podfile');
const xcodeProjectPath = path.join(root, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');
const iosAppDir = path.join(root, 'ios', 'App', 'App');
const iosCapacitorConfigPath = path.join(iosAppDir, 'capacitor.config.json');
const localBuildInfoPluginName = 'LocalBuildInfoPlugin';
const localBuildInfoPluginFileName = `${localBuildInfoPluginName}.swift`;
const localBuildInfoPluginSourcePath = path.join(root, 'native', 'ios', localBuildInfoPluginFileName);
const localBuildInfoPluginTargetPath = path.join(iosAppDir, localBuildInfoPluginFileName);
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

function makePbxId(seed, projectContent) {
  let counter = 0;
  while (counter < 100) {
    const id = crypto
      .createHash('sha1')
      .update(`${seed}:${counter}`)
      .digest('hex')
      .slice(0, 24)
      .toUpperCase();
    if (!projectContent.includes(id)) return id;
    counter += 1;
  }
  throw new Error(`Could not generate a unique PBX id for ${seed}.`);
}

function ensureLocalBuildInfoPluginFile() {
  if (!fs.existsSync(localBuildInfoPluginSourcePath)) {
    throw new Error(`Missing local iOS plugin source: ${localBuildInfoPluginSourcePath}`);
  }

  if (!fs.existsSync(iosAppDir)) {
    return { changed: false, skipped: 'missing-ios-app-dir' };
  }

  const source = fs.readFileSync(localBuildInfoPluginSourcePath, 'utf8');
  const current = fs.existsSync(localBuildInfoPluginTargetPath)
    ? fs.readFileSync(localBuildInfoPluginTargetPath, 'utf8')
    : '';

  if (current === source) {
    return { changed: false };
  }

  fs.writeFileSync(localBuildInfoPluginTargetPath, source, 'utf8');
  return { changed: true };
}

function ensureLocalBuildInfoPluginRegistration() {
  if (!fs.existsSync(iosCapacitorConfigPath)) {
    return { changed: false, skipped: 'missing-capacitor-config' };
  }

  const config = JSON.parse(fs.readFileSync(iosCapacitorConfigPath, 'utf8'));
  const list = Array.isArray(config.packageClassList) ? config.packageClassList : [];
  if (list.includes(localBuildInfoPluginName)) {
    return { changed: false };
  }

  config.packageClassList = [...list, localBuildInfoPluginName];
  fs.writeFileSync(iosCapacitorConfigPath, `${JSON.stringify(config, null, '\t')}\n`, 'utf8');
  return { changed: true };
}

function ensureLocalBuildInfoPluginInXcodeProject(projectContent) {
  if (projectContent.includes(`/* ${localBuildInfoPluginFileName} in Sources */`)) {
    return { changed: false, content: projectContent };
  }

  const fileRefId = makePbxId(`${localBuildInfoPluginFileName}:fileRef`, projectContent);
  const buildFileId = makePbxId(`${localBuildInfoPluginFileName}:buildFile`, `${projectContent}${fileRefId}`);
  let content = projectContent;

  content = content.replace(
    /(\/\* Begin PBXBuildFile section \*\/\r?\n)/,
    `$1\t\t${buildFileId} /* ${localBuildInfoPluginFileName} in Sources */ = {isa = PBXBuildFile; fileRef = ${fileRefId} /* ${localBuildInfoPluginFileName} */; };\n`
  );

  content = content.replace(
    /(\/\* Begin PBXFileReference section \*\/\r?\n)/,
    `$1\t\t${fileRefId} /* ${localBuildInfoPluginFileName} */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = ${localBuildInfoPluginFileName}; sourceTree = "<group>"; };\n`
  );

  const appGroupRegex =
    /(\/\* App \*\/ = \{\r?\n\s+isa = PBXGroup;\r?\n\s+children = \(\r?\n)([\s\S]*?)(\r?\n\s+\);\r?\n\s+path = App;)/;
  if (!appGroupRegex.test(content)) {
    throw new Error('Could not find the App PBXGroup while adding LocalBuildInfoPlugin.swift.');
  }
  content = content.replace(appGroupRegex, (match, start, children, end) => {
    if (children.includes(localBuildInfoPluginFileName)) return match;
    const appDelegateLineRegex = new RegExp(
      `(\\r?\\n\\s+[A-F0-9]{24} \\/\\* AppDelegate\\.swift \\*\\/,)`
    );
    if (appDelegateLineRegex.test(children)) {
      return `${start}${children.replace(appDelegateLineRegex, `$1\n\t\t\t\t${fileRefId} /* ${localBuildInfoPluginFileName} */,`)}${end}`;
    }
    return `${start}${children}\n\t\t\t\t${fileRefId} /* ${localBuildInfoPluginFileName} */,${end}`;
  });

  const sourcesRegex =
    /(\/\* Sources \*\/ = \{\r?\n\s+isa = PBXSourcesBuildPhase;\r?\n\s+buildActionMask = \d+;\r?\n\s+files = \(\r?\n)([\s\S]*?)(\r?\n\s+\);\r?\n\s+runOnlyForDeploymentPostprocessing = 0;)/;
  if (!sourcesRegex.test(content)) {
    throw new Error('Could not find the Sources build phase while adding LocalBuildInfoPlugin.swift.');
  }
  content = content.replace(sourcesRegex, (match, start, files, end) => {
    if (files.includes(localBuildInfoPluginFileName)) return match;
    const normalizedFiles = /\r?\n$/.test(files) ? files : `${files}\n`;
    return `${start}${normalizedFiles}\t\t\t\t${buildFileId} /* ${localBuildInfoPluginFileName} in Sources */,\n${end}`;
  });

  return {
    changed: content !== projectContent,
    content
  };
}

function ensureLocalBuildInfoPlugin() {
  const fileResult = ensureLocalBuildInfoPluginFile();
  const registrationResult = ensureLocalBuildInfoPluginRegistration();
  let projectChanged = false;

  if (fs.existsSync(xcodeProjectPath)) {
    const original = fs.readFileSync(xcodeProjectPath, 'utf8');
    const result = ensureLocalBuildInfoPluginInXcodeProject(original);
    if (result.changed) {
      fs.writeFileSync(xcodeProjectPath, result.content, 'utf8');
      projectChanged = true;
    }
  } else {
    console.log(`[configure-capacitor-ios] skipped LocalBuildInfoPlugin Xcode patch: ${xcodeProjectPath} not found`);
  }

  if (registrationResult.skipped) {
    console.log(`[configure-capacitor-ios] skipped LocalBuildInfoPlugin registration: ${registrationResult.skipped}`);
  }

  return {
    changed: fileResult.changed || registrationResult.changed || projectChanged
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
  const localBuildInfoPluginResult = ensureLocalBuildInfoPlugin();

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

  if (!plistChanged && !swiftChanged && !storyboardChanged && !deploymentTargetResult.changed && !localBuildInfoPluginResult.changed) {
    console.log(
      `[configure-capacitor-ios] already configured with URL scheme "${CALLBACK_SCHEME}", iOS ${IOS_DEPLOYMENT_TARGET}+ deployment target, portrait-only orientations, dark-content status bar defaults, iOS privacy usage descriptions, shake-to-undo disabled, and LocalBuildInfoPlugin`
    );
    return;
  }

  console.log(
    `[configure-capacitor-ios] updated iOS configuration (deploymentTarget=${deploymentTargetResult.changed}, localBuildInfoPlugin=${localBuildInfoPluginResult.changed}, plist=${plistChanged}, appDelegate=${swiftChanged}, storyboard=${storyboardChanged})`
  );
}

main();

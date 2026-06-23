const fs = require('fs');
const { loadConfig } = require('@capacitor/cli/dist/config');
const { addIOS } = require('@capacitor/cli/dist/ios/add');
const { editProjectSettingsIOS } = require('@capacitor/cli/dist/ios/common');

async function main() {
  const config = await loadConfig();

  if (fs.existsSync(config.ios.platformDirAbs)) {
    console.log(`[add-capacitor-ios-platform] iOS platform already exists at ${config.ios.platformDir}`);
    return;
  }

  await addIOS(config);
  await editProjectSettingsIOS(config);
  console.log('[add-capacitor-ios-platform] iOS platform added without running pod install');
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exit(1);
});

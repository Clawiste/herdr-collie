import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const IOS = "com.apple.CoreSimulator.SimRuntime.iOS-26-5";
export const IPHONE = "com.apple.CoreSimulator.SimDeviceType.iPhone-17e";

const RUNTIMES = {
  runtimes: [
    {
      identifier: IOS,
      name: "iOS 26.5",
      version: "26.5",
      platform: "iOS",
      isAvailable: true,
      supportedDeviceTypes: [
        { identifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro", name: "iPhone 17 Pro", productFamily: "iPhone" },
        { identifier: IPHONE, name: "iPhone 17e", productFamily: "iPhone" },
      ],
    },
  ],
};

const PHONES = {
  result: {
    devices: [
      {
        properties: {
          hardware: { reality: "physical", platform: "iOS", udid: "00000000-0000000000000001", marketingName: "iPhone 15" },
          software: { osVersionNumber: { stringValue: "26.5" } },
          state: { name: "Test phone", developerModeStatus: { enabled: { mode: 1 } } },
          connection: { state: "disconnected", pairingState: "paired" },
        },
      },
    ],
  },
};

const SCHEME = `<Scheme><LaunchAction><BuildableProductRunnable><BuildableReference
  BuildableName = "Shop.app"/></BuildableProductRunnable></LaunchAction></Scheme>`;

/**
 * An iOS app `Shop` that collie finds in the folder, and a stand-in for `xcrun` that only lists, so nothing can be booted.
 *
 * @param {string} bin  The first folder on the PATH of the test's collie.
 * @param {string} folder
 */
export async function fakeXcode(bin, folder) {
  const xcrun = `#!/bin/sh
case "$1 $2 $3" in
  "simctl list runtimes") echo '${JSON.stringify(RUNTIMES)}' ;;
  "simctl list devices") echo '{"devices":{}}' ;;
  "devicectl list devices") echo '${JSON.stringify(PHONES)}' ;;
  *) exit 1 ;;
esac
`;
  await writeFile(join(bin, "xcrun"), xcrun, { mode: 0o755 });
  const schemes = join(folder, "Shop.xcodeproj/xcshareddata/xcschemes");
  await mkdir(schemes, { recursive: true });
  await writeFile(join(schemes, "Shop.xcscheme"), SCHEME);
}

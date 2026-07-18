import { join } from 'node:path'
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses'

export default async function hardenElectron(context) {
  const productName = context.packager.appInfo.productFilename
  const executableName = context.electronPlatformName === 'linux' ? context.packager.executableName : productName
  const executable =
    context.electronPlatformName === 'darwin'
      ? join(context.appOutDir, `${productName}.app`, 'Contents', 'MacOS', productName)
      : join(context.appOutDir, context.electronPlatformName === 'win32' ? `${productName}.exe` : executableName)

  await flipFuses(executable, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: context.electronPlatformName === 'darwin',
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true
  })
}

import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerDMG } from '@electron-forge/maker-dmg';
import { MakerZIP } from '@electron-forge/maker-zip';

const config: ForgeConfig = {
  packagerConfig: {
    name: 'Site Scraper',
    executableName: 'site-scraper',
    appBundleId: 'com.macphersondesigns.site-scraper',
    icon: './assets/icon',
    asar: {
      unpack: '**/{*.node,*.dll,*.so,*.dylib}',
    },
    extraResource: ['./playwright-browsers'],
    osxSign: {},
  },

  makers: [
    new MakerDMG({
      format: 'ULFO',
      name: 'Site Scraper',
    }),
    new MakerZIP({}, ['darwin']),
  ],
};

export default config;

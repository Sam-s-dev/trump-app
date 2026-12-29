import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'app.warnox.archive',
  appName: 'WARNOX',
  webDir: 'dist',
  android: { allowMixedContent: false },
  plugins: {
    LocalNotifications: { smallIcon: 'ic_stat_warnox', iconColor: '#0F4C45' },
  },
}
export default config

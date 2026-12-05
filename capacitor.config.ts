import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.track4race.viewer',
  appName: 'track4race',
  webDir: 'dist',
  ios: {
    // La pantalla de navegación se desplaza internamente cuando hace falta,
    // pero el WebView no rebota ni desplaza toda la app en el iPad.
    scrollEnabled: false,
    // 'never' + viewport-fit=cover: el WebView ocupa toda la pantalla y el CSS
    // reserva las zonas seguras con env(safe-area-inset-*). Con 'always' iOS
    // desplazaba el contenido pero no lo encogía, y en iPhone se cortaba abajo.
    contentInset: 'never',
  },
  server: {
    // El bundle es local (webDir); solo permitimos navegación saliente hacia el
    // dominio de producción por si algún enlace externo lo necesita.
    allowNavigation: ['track4race.com', '*.track4race.com'],
  },
};

export default config;

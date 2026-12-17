import {bootstrapApplication} from '@angular/platform-browser';
import {App} from './app/app';
import {appConfig} from './app/app.config';
import {isDevMode} from '@angular/core';

bootstrapApplication(App, appConfig).then(() => {
  if (!isDevMode() && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', {updateViaCache: 'none'}).catch(() => {
      console.warn('Не удалось подготовить автономный режим.');
    });
  }
}).catch((err) => console.error(err));

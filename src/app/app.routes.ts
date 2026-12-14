import {ChangeDetectionStrategy, Component} from '@angular/core';
import {Routes} from '@angular/router';

@Component({
  selector: 'app-route-placeholder',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '',
})
class RoutePlaceholder {}

export const routes: Routes = [
  {path: '', component: RoutePlaceholder},
  {path: 'payment/return', component: RoutePlaceholder},
];

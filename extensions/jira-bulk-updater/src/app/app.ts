import { ChangeDetectionStrategy, Component } from '@angular/core';
import { BulkUpdaterComponent } from './features/bulk-updater/bulk-updater.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [BulkUpdaterComponent],
  template: '<app-bulk-updater />',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class App {}

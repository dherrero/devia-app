import {
  ChangeDetectionStrategy,
  Component,
  input,
  inject,
} from '@angular/core';
import { DV_LABELS } from '../../labels';
import { DvChatAvatarComponent } from '../chat-avatar/component';

@Component({
  selector: 'dv-user-bubble',
  imports: [DvChatAvatarComponent],
  templateUrl: './component.html',
  styleUrl: './component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DvUserBubbleComponent {
  protected readonly labels = inject(DV_LABELS);
  readonly content = input.required<string>();
  readonly avatarLabel = input('U');
}

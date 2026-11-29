import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const read = (rel: string): string => fs.readFileSync(path.resolve(__dirname, '../../renderer/app', rel), 'utf8');

describe('transient notices stay clear of the composer (T-667)', () => {
  it('stacks toasts, upgrade and method cards in one wrapper', () => {
    const html = read('app.component.html');
    const wrapper = /<div class="dsm-notices">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
    expect(wrapper).toContain('<ds-toasts');
    expect(wrapper).toContain('<ds-upgrade-toast');
    expect(wrapper).toContain('<ds-starter-kit-intro');
  });

  it('anchors the wrapper to the top, not the bottom edge where the Send/Stop buttons live', () => {
    const scss = read('app.component.scss');
    const rule = /\.dsm-notices\s*\{([^}]*)\}/.exec(scss)?.[1] ?? '';
    expect(rule).toMatch(/top:/);
    expect(rule).not.toMatch(/bottom:/);
  });

  it('no notice component positions itself at the bottom any more', () => {
    for (const f of ['layout/toasts/toasts.component.scss', 'layout/upgrade/upgrade-toast.component.scss', 'layout/starter-kit/starter-kit-intro.component.scss']) {
      expect(read(f)).not.toContain('--dv-statusbar-h');
    }
  });
});

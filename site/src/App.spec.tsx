import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';
import type { GuideExtension } from './templates/GuideSite';
import { resolveVersionMeta } from '../scripts/resolve-version.mjs';

const TEST_META = {
  name: 'demo-plugin',
  version: '1.4.2',
  tag: 'v1.4.2',
  commit: 'abc1234',
  builtAt: '2026-12-10T18:00:00Z',
  marketplace: 'ryanhelms/marketplace',
  source: 'plugin.json',
};

describe('Plugin site template', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('displays the live plugin version across header, build facts, and status bar', () => {
    render(<App meta={TEST_META} />);
    const versionMatches = screen.getAllByText('v1.4.2');
    expect(versionMatches.length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText('abc1234').length).toBeGreaterThanOrEqual(2);
  });

  it('exposes the Documentation link in the header and renders the OKF /docs browser', () => {
    render(<App meta={TEST_META} />);
    const docsLinks = screen.getAllByRole('link', { name: 'Documentation' });
    expect(docsLinks.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(docsLinks[0]!);
    expect(window.location.pathname).toBe('/docs');
    expect(screen.getByRole('heading', { level: 1, name: /documentation/i })).toBeInTheDocument();
  });

  it('opens a local guide page from documentation search', ({ onTestFinished }) => {
    // jsdom lacks the native dialog method used by the shared search UI.
    if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
        configurable: true,
        value(this: HTMLDialogElement): void {
          this.open = true;
        },
      });
      onTestFinished(() => {
        Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
      });
    }

    const extension: GuideExtension = {
      navigation: [{ label: 'Registry guide', href: '/registry' }],
      entries: [{ title: 'Scan walkthrough', detail: 'Inspect the registry', href: '/registry/scan' }],
      renderPage: (path) => <h1>{path}</h1>,
    };
    window.history.replaceState(null, '', '/docs');
    render(<App extension={extension} />);
    expect(screen.getByRole('heading', { level: 1, name: /documentation/i })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const search = screen.getByRole('textbox', { name: 'Search documentation' });
    fireEvent.change(search, { target: { value: 'Scan walkthrough' } });
    fireEvent.keyDown(search, { key: 'Enter' });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '/registry/scan' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Registry guide' })).toHaveAttribute('aria-current', 'page');
  });

  it('switches harness install commands when selecting another tab', () => {
    render(<App meta={TEST_META} />);
    const codexTab = screen.getByRole('tab', { name: 'OpenAI Codex' });
    fireEvent.click(codexTab);
    expect(codexTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/codex plugin marketplace add/i)).toBeInTheDocument();
  });

  it('toggles between dark and light themes on documentElement', () => {
    document.documentElement.dataset.theme = 'dark';
    render(<App meta={TEST_META} />);
    const toggle = screen.getByRole('button', { name: /toggle color theme/i });
    fireEvent.click(toggle);
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('resolves version from VITE_PLUGIN_VERSION env override first', () => {
    const resolved = resolveVersionMeta(process.cwd(), {
      VITE_PLUGIN_NAME: 'override-plugin',
      VITE_PLUGIN_VERSION: '2.3.4',
      VITE_GIT_SHA: 'deadbeef1234',
      VITE_BUILD_DATE: '2026-12-10T12:00:00Z',
    });
    expect(resolved.name).toBe('override-plugin');
    expect(resolved.version).toBe('2.3.4');
    expect(resolved.tag).toBe('v2.3.4');
    expect(resolved.commit).toBe('deadbee');
    expect(resolved.source).toBe('env');
  });
});

import { render } from 'preact';
import { BrandLogo } from '../designs/console/system/components/BrandLogo';
import { Button } from '../designs/console/system/components/Button';
import '../designs/console/system/tokens/console.css';
import '../designs/console/system/tokens/light.css';
import '../designs/console/system/components.css';
import './team-entry.css';

const { entryState, identity, gateway } = document.body.dataset;
const ja = navigator.language.startsWith('ja');
const copy = ja ? {
  signed_out: ['チームゲートウェイでサインイン', 'チームゲートウェイでサインインしてから、このページに戻ってください。'],
  not_ready: ['オーナーの準備ができていません', 'サインイン済みです。オーナーの設定をチーム管理者に依頼してください。'],
  unreachable: ['オーナーに接続できません', 'サインインは維持されています。再接続しても解決しない場合は、チーム管理者にお問い合わせください。'],
  gateway: 'チームゲートウェイを開く', manage: 'ゲートウェイのセッションを管理', retry: '再接続', account: 'サインイン中:',
} : {
  signed_out: ['Sign in at your team gateway', 'Studio uses the account from your team gateway. Sign in there, then return to this page.'],
  not_ready: ['Your owner is not ready', 'You are signed in, but your Shellboy owner is not set up yet. Ask your team admin to finish setting it up.'],
  unreachable: ['Your owner is unreachable', 'You are still signed in. Retry the connection. If it still fails, contact your team admin.'],
  gateway: 'Open team gateway', manage: 'Manage gateway session', retry: 'Retry connection', account: 'Signed in as',
};
const state = entryState === 'not_ready' || entryState === 'unreachable' ? entryState : 'signed_out';
const [heading, description] = copy[state];
document.documentElement.lang = ja ? 'ja' : 'en';
document.documentElement.dataset.ds = matchMedia('(prefers-color-scheme: dark)').matches ? 'console' : 'light';
render(<main class="team-entry">
  <header class="team-entry-brand"><BrandLogo /> Shellboy Studio</header>
  <section class="team-entry-content" aria-labelledby="team-entry-heading">
    <h1 id="team-entry-heading">{heading}</h1>
    {identity && <p class="muted caption">{copy.account} {identity}</p>}
    <p>{description}</p>
    <div class="team-entry-actions">
      {state === 'unreachable' && <Button variant="primary" onClick={() => location.reload()}>{copy.retry}</Button>}
      {gateway && <a class="nav-link" href={gateway}>{state === 'signed_out' ? copy.gateway : copy.manage}</a>}
    </div>
  </section>
</main>, document.getElementById('app')!);

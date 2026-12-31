import { entryLanguage } from './browser-language';
import { render } from 'preact';
import { BrandLogo } from '../designs/console/system/components/BrandLogo';
import { PageHeader } from '../designs/console/system/components/PageHeader';
import { Button } from '../designs/console/system/components/Button';
import '../designs/console/system/tokens/console.css';
import '../designs/console/system/tokens/light.css';
import '../designs/console/system/components.css';
import './team-entry.css';
import { SignOut } from '../designs/console/system/components/SignOut';
import { signOut } from './team-session';
import { SessionCopy } from '../data/src/session-copy';

const { entryState, identity, gateway, authMode } = document.body.dataset;
const oidc = authMode === 'oidc';
const ja = entryLanguage() === 'ja';
const copy = ja ? ({
  oidc: ['Studio にサインイン', 'チームのアカウントでサインインしてください。'], signIn: 'サインイン', signOut: 'サインアウト', retrySignOut: 'サインアウトを再試行', signingOut: 'サインアウトしています。',
  signed_out: ['チームのサインインページでサインイン', 'チームのサインインページでサインインしてから、このページに戻ってください。'],
  not_ready: ['Core の準備ができていません', 'サインイン済みです。Core の設定をチーム管理者に依頼してください。'],
  unreachable: ['Core に接続できません', 'サインインは維持されています。再接続しても解決しない場合は、チーム管理者にお問い合わせください。'],
  gateway: 'チームのサインインページを開く', 'teamEntry.retryConnection': '再接続', account: 'サインイン中:',
  gatewayAccount: (name: string) => `チームのアカウントでサインイン中: ${name}`, manageGateway: 'チームのセッションを管理',
} as const) : ({
  oidc: ['Sign in to Studio', 'Use your team account to sign in.'], signIn: 'Sign in', signOut: 'Sign out', retrySignOut: 'Retry sign-out', signingOut: 'Waiting for sign-out to finish.',
  signed_out: ['Sign in with your team account', 'Sign in on your team’s sign-in page, then return to Studio.'],
  not_ready: ['Your Core is not ready', 'You are signed in, but your Core is not set up yet. Ask your team admin to finish setting it up.'],
  unreachable: ['Your Core is unreachable', 'You are still signed in. Retry the connection. If it still fails, contact your team admin.'],
  gateway: 'Open team sign-in page', 'teamEntry.retryConnection': 'Retry connection', account: 'Signed in as',
  gatewayAccount: (name: string) => `Signed in as ${name} with your team account`, manageGateway: 'Manage team session',
} as const);
// This page keeps its own copy; its one Retry draws a fixed Retry key through it (Button, Studio issue 658).
const t = (key: 'teamEntry.retryConnection') => copy[key];
const state = entryState === 'not_ready' || entryState === 'unreachable' ? entryState : 'signed_out';
const [heading, description] = oidc && state === 'signed_out' ? copy.oidc : copy[state];
document.documentElement.lang = ja ? 'ja' : 'en';
document.documentElement.dataset.ds = matchMedia('(prefers-color-scheme: dark)').matches ? 'console' : 'light';
render(<main class="team-entry">
  <header class="team-entry-brand"><BrandLogo /> Shellboy Studio</header>
  <div class="team-entry-content">
    <PageHeader title={heading} description={identity ? !oidc && state === 'unreachable' ? copy.gatewayAccount(identity) : `${copy.account} ${identity}` : undefined} />
    <p>{description}</p>
    {(state === 'unreachable' || (state === 'not_ready' && gateway)) && <div class="team-entry-actions">
      {state === 'unreachable' && <Button variant="retry" onClick={() => location.reload()}>{t('teamEntry.retryConnection')}</Button>}
      {oidc ? <SignOut onSignOut={() => signOut(() => new SessionCopy(() => sessionStorage).end())} label={copy.signOut} t={() => copy.retrySignOut} pendingReason={copy.signingOut} /> : gateway && <a class="nav-link" href={gateway}>{copy.manageGateway}</a>}
    </div>}
    {state === 'signed_out' && gateway && <div><Button variant="primary" href={gateway}>{oidc ? copy.signIn : copy.gateway}</Button></div>}
  </div>
</main>, document.getElementById('app')!);

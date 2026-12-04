import type { ComponentProps } from 'preact';
import type { AppsHost } from '../../designs/console/screens/Apps';
import { SectionNav, type SectionNavItem } from '../../designs/console/system/components/SectionNav';
import { formatRoute } from '../../ui-core/src';
import { appTabKey } from '../../ui-core/src/apps';

type Model = ComponentProps<typeof AppsHost>['context']['model'];
export function AppsSections({ model }: { model:Model }) {
  const t = model.t.value;
  const route = model.route.value;
  const tabs = model.apps.tabs.value;
  const items: (SectionNavItem & { status?:string; close?:()=>void; closeLabel?:string })[] = [{
    key:'all', href:formatRoute({view:'apps'}), role:'nav.apps', label:t('apps.all'),
    current:!tabs.some(tab=>tab.name===route.appName && tab.instance===route.appInstance),
  }, ...tabs.map(tab=>{
    const current = route.appName===tab.name && route.appInstance===tab.instance;
    return { key:appTabKey(tab.name,tab.instance), role:'nav.apps' as const, current,
      label:tab.instance?`${tab.title}: ${tab.instance}`:tab.title,
      href:formatRoute({view:'apps',appName:tab.name,...(tab.instance?{appInstance:tab.instance}:{})}),
      status:tab.errors.length?t('apps.errors',{n:tab.errors.length}):undefined,
      closeLabel:t('apps.close',{name:tab.title}),
      close:()=>{model.apps.close(tab.name,tab.instance); if(current) model.navigate({view:'apps'});},
    };
  })];
  return <SectionNav title={t('view.apps')} items={items}/>;
}

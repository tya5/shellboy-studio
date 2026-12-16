# Render lifetime

Preact owns mounted elements. Nothing else may keep one.

Every closure created during a render shares that render's scope. A closure that outlives the render, such as an event handler, a memoized callback or a prop kept by a child that did not re-render, keeps every captured binding of that scope. A Preact element keeps its parent and children links after it is mounted, so one captured element keeps the whole tree of its render, and that tree's props keep closures from older renders. The result is a chain of render generations that grows with every update and never ends (Studio #144: about 1 MiB and 48 closed-menu subtrees per generation).

## Rules

- **Hooks return data and handlers, never elements.** A component renders from that data at its own render site. Examples: `useRowMenu` with `RowMenuTrigger` and `RowMenu`; `useConversationPanel` with `PanelToggle`; `useSidebarThreadSelection` with `SidebarSelectionStart`, `SidebarSelectionBar`, `SidebarSelectionCheckbox` and `SidebarSelectionDialog`.
- **A binding that holds elements is used only directly in its own render.** Do not reference it inside a nested function: an event handler, an effect, a render callback, or a `.map` callback. A `.map` callback counts, because capturing the binding there moves it into the scope that every other closure of the render keeps. Render it from a component that receives data, or build the list without a callback.
- **Layouts are components, not closures over render locals.** App builds `AppShell`, `AppThreadTools` and `AppThreadList` from data and handlers. A closure that returns elements (a render function) is allowed when it captures no element binding.
- **Closed menus build nothing.** `Menu` renders nothing while closed (Radix unmounts closed content). Opening builds the panel and its entries.

No cap, periodic reset or remount timer replaces these rules: they remove the second owner instead of limiting what it keeps.

## Enforcement

`node designs/console/system/check-render-lifetime.mjs` runs in `npm run check`. It rejects:

- an element binding referenced inside a nested function of the function that declares it;
- a `use*` hook whose returned value holds JSX or an element binding.

An element binding is a variable whose value is built from JSX, or that receives an element binding outside a nested function: through an object or array literal, destructuring, an intermediate variable, a write through it (`ref.current = <X />`), or the result of a hook that returns elements (`const menu = useMenu()`). The check follows these to a fixed point across files. Values whose type is a string, number, boolean, `null` or `undefined` (`panel.kind`, `!!footer`, `a === b`) carry no element.

A function value is a render function, not an element. A function passed as a call argument (`rows.map(row => <Row />)`, `useMemo(() => <View />)`) produces the value, so its JSX counts.

References: [Radix Dropdown Menu](https://www.radix-ui.com/primitives/docs/components/dropdown-menu) (content is unmounted while closed unless `forceMount`); [Preact hooks](https://preactjs.com/guide/v10/hooks/).

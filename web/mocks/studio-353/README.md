# Studio #353: Settings chrome

This mock mounts the actual Console and Settings components on synthetic data.
From `web/mocks/studio-353/`, run `npm exec -- vite --host 127.0.0.1 --port 4353 --strictPort`,
then open `http://127.0.0.1:4353/` (`?lang=ja` for Japanese).

At 1440 CSS px, the Settings navigation and General pane have their own
headings; the existing desktop Sidebar opens Conversation. At 390 CSS px,
the existing section chooser and General heading stay in place; Conversation
in the bottom navigation leaves Settings. Neither layout has a duplicate
breadcrumb row or page Close button. No owner or installed Studio is used.
Use this mock for browser viewport and touch checks. The mounted DOM test
checks link activation and route/pane replacement, not responsive visibility.

Studio #605 captures at 63b4c2b9: the real Studio console (light theme) on the mock-1224b fixture owner, headless Chrome, 1280 and 390.
impl/: Large Threads list before measuring (-a) and after "選んだスレッドを測定" (-m); the review card of one Thread (605r, -r).
Pixel diff against the approved mock images (.local/looks/mock-1224b/images, 605-after-*-m and 605r-after-*-r):
  605-after-1280-m: 12 px differ (the sidebar spinner only); 605-after-390-m: 0; 605-after-1280-a: 0;
  605r-after-1280-r: 56 px (sidebar spinner only); 605r-after-390-r: 0.
  605-after-390-a is an earlier one-line mock state; the decision (8019834112) names two lines at 390, as 605-after-390-m and impl 390-a show.
other/: the Storage page and the Conversation right panel, main d108a5e (base) vs 63b4c2b9 (rows), 1280 and 390.
  Differing pixels lie only on animated spinners (sidebar, header, the running child's mark, the tool row): no other Section moved.

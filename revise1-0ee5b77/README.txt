Studio #601 REVISE #1 captures: an http Thread (cloud-main) over a Core restart. Real Studio console, headless Chrome, theme console, 1280 and 390.
before = 4b88f7f, after = 0ee5b77. Steps: 1-connected -> 2-lost (connection dropped) -> 3-restarted-held (same data dir, new instance_id, config.get held)
-> 4-read-failed (that config.get fails). composer = the composer row; settings = the Thread tab of the right panel.
before: the effort label goes at 2, the ring and both summary rows at 3 and stay away at 4.
after: ring, effort label and both rows stay throughout. facts-*.json lists ring / effort / rows per shot.

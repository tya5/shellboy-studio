# Slide review mock (#522)

This is a design proposal, not the current product contract. The direction is
approved; the look still needs approval before implementation.

[Open the original matrix and references](https://github.com/tya5/shellboy-studio/issues/522#issuecomment-7772471435).
Use the original matrix for every before frame and for the after frames for
steps 1, 1b, 2, and 3. For steps 4 and 5, use the
[eight v2 after frames](https://github.com/tya5/shellboy-studio/issues/522#issuecomment-7773275859)
instead. Both show each note's slide path and full-image percentage bounds;
frame 5 shows the empty Composer after Send and the crop attachments in note
order.

The original 48 images are kept on the image-only evidence branch at
[`02d445cb2709906931940fc75e6994faa19e47ac`](https://github.com/tya5/shellboy-studio/tree/02d445cb2709906931940fc75e6994faa19e47ac).
Paired frames use Studio `35778d398c35f73e766f33032814c4cb1af4e577` as the
baseline, at 1280 and 390 pixels in light and dark.

| Frame | Review step |
| --- | --- |
| 1 | Open an inline slide from a three-image reply. |
| 1b | Browse twelve slides in a wrapping thumbnail grid, then navigate within that reply. |
| 2 | Inspect slide 2 with zoom, pan, navigation, and Close. |
| 3 | Mark a region of the slide and add a note. |
| 4 | Review two pending notes in Composer, each with a crop, filename, and note text. |
| 5 | Send once; History shows ordinary text and image attachments. |

Chrome exercised the flow with synthetic slides and saved-message receipts.
This does not verify a live owner, touch gestures, or a keyboard method for
marking a rectangle. The mock introduces no product code or History item kind.

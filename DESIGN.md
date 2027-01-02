---
name: Julia
description: A household cookbook kept as a used apothecary receipt book, printed on parchment in umber, madder and sage.
world: "apothecary-1750"
colors:
  madder: "#a24f3f"
  madder-deep: "#893e31"
  sage: "#6f7c5a"
  sage-deep: "#667253"
  paper: "#f6f1e6"
  clean: "#fffdf8"
  panel: "#efe2cf"
  ink: "#2e2119"
  umber: "#5a3e2e"
  rule: "#d6c8b5"
  rule-soft: "#dcc8ad"
  disabled: "#b5a58e"
typography:
  display:
    fontFamily: "IM Fell English, Georgia, serif"
    fontSize: "42px"
    fontWeight: 400
    lineHeight: 1.12
    letterSpacing: "0em"
  letter:
    fontFamily: "IM Fell English, Georgia, serif"
    fontSize: "34px"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "0em"
  heading:
    fontFamily: "IM Fell English SC, IM Fell English, Georgia, serif"
    fontSize: "22px"
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: "0.06em"
  body:
    fontFamily: "Libre Caslon Text, Georgia, serif"
    fontSize: "19px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  label:
    fontFamily: "IM Fell English SC, IM Fell English, Georgia, serif"
    fontSize: "19px"
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: "0.02em"
rounded:
  sm: "4px"
  md: "6px"
  lg: "16px"
  pill: "20px"
spacing:
  2xs: "4px"
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "24px"
  xl: "36px"
components:
  button-add:
    backgroundColor: "{colors.madder}"
    textColor: "{colors.clean}"
    rounded: "{rounded.sm}"
    padding: "8px 18px"
    height: "46px"
  button-add-hover:
    backgroundColor: "{colors.madder-deep}"
    textColor: "{colors.clean}"
    rounded: "{rounded.sm}"
    padding: "8px 18px"
    height: "46px"
  button-import:
    backgroundColor: "transparent"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "8px 18px"
    height: "46px"
  button-start-cooking:
    backgroundColor: "{colors.madder}"
    textColor: "{colors.clean}"
    rounded: "{rounded.sm}"
    height: "56px"
    width: "100%"
  search-field:
    backgroundColor: "{colors.clean}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "12px 18px"
    height: "88px"
  jar-label:
    backgroundColor: "{colors.clean}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "10px 18px"
  ingredient-panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  recent-flap:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.umber}"
    padding: "16px"
    height: "68px"
  nav-link:
    textColor: "{colors.paper}"
    typography: "{typography.label}"
    padding: "8px 0"
  nav-link-active:
    textColor: "{colors.paper}"
    typography: "{typography.label}"
    padding: "8px 0"
---

# Design System: Julia

## Overview

**Creative North Star: "The Used Receipt Book"**

Julia looks like an eighteenth-century household receipt book that has been cooked from for years. Parchment is the ground, umber the ink, madder the hand that wrote in the margins, sage the cloth binding. Nothing is new, glossy or photographic. The interface is a book held open: one column of text, ruled edges, labels pasted in, and the marks a cook leaves to find their place again.

The density is that of a printed page, not an app. Reading text is set at arm's-length sizes on plain paper, and every ornament sits in the frame, in the masthead, the letter heads, the section rules and the jar labels. Colour is spent sparingly: madder marks what the cook touches or where they stopped, sage holds the structure, and umber draws every line. The result should feel owned rather than designed, with the warmth of a book that has been carried to the stove.

The world is fixed. There are no food photographs, no dark backgrounds, no grids and no boxed interface cards. The one deliberate departure from the locked sketch is the darker sage used for the masthead and the phone bottom bar, recorded under Colors.

**Key Characteristics:**

- Parchment ground (#f6f1e6) under umber ink text (#2e2119), never white on black.
- Two accent families only: madder for action and location, sage for structure.
- One centred column, read straight down.
- Decoration in the frame, plain paper for reading.
- IM Fell English for titles and labels, Libre Caslon Text for every read sentence.
- Rasters are engraved marks only: the logo lockup, the basket, the install icons.

## Colors

A warm parchment palette of three inks, with one red reserved for the cook's own marks.

### Primary

- **Faded Madder** (#a24f3f): the action and location colour. Fills the Add recipe and Start cooking buttons, colours the step numbers, the A to Z letter heads, the "You stopped here" marker and the section ornament lines on the recipe page. It is the only saturated colour in the system.
- **Deep Madder** (#893e31): the pressed state for every madder fill. Hover on Add recipe and Start cooking. Never used as a text colour.

### Secondary

- **Dried Sage** (#6f7c5a): the structural colour. Draws the jar label borders and their outer ring, letter-head rules, section rules, the ingredient panel divider and the nutrition rule. Also the checked state of the Under 30 minutes switch. This is the locked value from the sketch and it stays on lines and rings.
- **Deep Sage** (#667253): the masthead and the phone bottom bar, plus the recipe page's small-caps section heading text. This is a deliberate departure from the locked #6f7c5a, chosen because cream text on the locked sage measures 3.96:1.

### Neutral

- **Parchment** (#f6f1e6): the page ground behind everything, and the gap colour that shows between the two rings of a jar label.
- **Clean Paper** (#fffdf8): surfaces that hold text inside a frame: jar labels, the search field, the folds, the "Serves" label, step navigation buttons.
- **Old Panel** (#efe2cf): the full ingredient panel, the Recently opened flap and the written-ingredient box. Also the inside of the fold reveal.
- **Umber Ink** (#2e2119): all reading text, titles, and the ink of the engraved marks.
- **Umber Frame** (#5a3e2e): every border that is not sage or madder, plus meta text, back links, provenance lines and italic notes.
- **Warm Rule** (#d6c8b5): the divider inside the nutrition summary.
- **Soft Rule** (#dcc8ad): the hairline between ingredient rows in a panel.
- **Quiet Letter** (#b5a58e): A to Z letters with no recipes behind them.

### Named Rules

**The Deep Sage Rule.** The masthead and the phone bottom bar use #667253, never the locked #6f7c5a. Cream on #6f7c5a measures 3.96:1. Borders, rings, rules and ornaments keep #6f7c5a. Do not lighten the bar back, and do not move the deep value onto a line.

**The Madder Is The Hand Rule.** Madder marks what the cook touches or where they are: primary buttons, step numbers, letter heads, the stopped-step ring, the synthetic marker. It never colours a paragraph, a heading of running text, or a general border.

**The Frame-Only Rule.** Ornament lives in the frame. The masthead, letter heads, section rules, jar labels and panels may be decorated. Reading text sits on plain paper with no fill and no ornament behind it.

## Typography

**Display Font:** IM Fell English (with Georgia, serif)
**Body Font:** Libre Caslon Text (with Georgia, serif)
**Label Font:** IM Fell English SC (with IM Fell English, then Georgia, serif)

**Character:** A seventeenth-century fell type for the parts that announce, and a calm Caslon for the parts that are read. The pairing is uneven on purpose. The old face carries the book's age; the reading face carries the recipe without strain at the stove. All faces are vendored locally by `scripts/vendor-fonts.ts` and served from `app/fonts/`, so no page asks a font service for anything.

### Hierarchy

- **Display** (400, 42px, 1.12, `text-wrap: balance`): the recipe title only. Drops to 34px below 900px.
- **Letter** (400 italic, 34px, 1): the library's alphabetical letter heads, set in madder with a sage rule running from the letter to the right edge.
- **Heading** (400, 22px, small caps, 0.06em): the recipe page's framed section heads in deep sage, between two short double rules, 30px above and 16px below.
- **Body** (400, 19px, 1.5): all reading on the shell. Library entries sit at 19px with 16px meta, ingredient rows at 19px, instructions at 20px with 1.7 line-height, written steps at 20px with 1.7.
- **Label** (400, 19px, small caps, 0.02em): the masthead navigation, Import, Add recipe, back links, the Serves label, step navigation buttons and the stopped marker. Buttons reach 22px on the primary action and 16px in the phone bar.

### Named Rules

**The Fell For Frames Rule.** IM Fell English and IM Fell English SC appear in titles, letter heads, section heads, step numbers, button labels and small marks. Any sentence a person reads is set in Libre Caslon Text.

**The One Arm's-Length Rule.** Reading text never drops below 17px, and cook-mode instructions stay at 20px with 1.65 line-height or more on phone. If a layout change would shrink body text, shrink the ornament instead.

## Layout

One centred column, read straight down. The library page is `calc(100% - 80px)` wide, capped at 860px, with a 22px top pad and 44px bottom pad. The recipe page narrows the same column to 760px so the measure stays comfortable at 19 to 20px. Below 900px the column becomes `auto` with 18px side margins, and the recipe page tightens to 16px.

The masthead is 112px tall with 40px side padding and a 36px gap between logo, navigation and commands, and it carries a 4px madder rule along its bottom edge. Between 901px and 1270px the padding drops to 24px, the gap to 22px, the logo to 62px and the nav links to 18px. Below 900px the bar is 76px with an 18px pad and a 52px logo, the desktop commands disappear, and the navigation becomes a fixed bottom bar with its own 2px umber top rule, 46px minimum touch targets and safe-area padding. The shell reserves 96px plus the safe area so the bar never covers content.

The A to Z strip is fixed to the right edge, 22px in, running from 200px down to 20px, 32px wide, with each live letter at 19px and each dead letter in quiet grey. On phone the strip narrows to 28px at 5px from the edge, and the library column keeps a 46px right margin so a title never runs under it.

Vertical rhythm is built from 4, 8, 12, 16, 24 and 36. Library entries space 22px apart, letter heads 12px from the column edge, ingredient rows 12px above and below, recipe sections 30px apart, the cook strip 12px padded and sticky to the top of the viewport.

**The One Column Rule.** Never introduce a grid, a card row or a multi-column list on the library. Entries are read top to bottom: title, then key ingredients, then time and servings.

**The Gutter For The Strip Rule.** On phone the library keeps its right margin of 46px so the fixed A to Z strip never covers a title or its meta line.

## Elevation & Depth

This is a hybrid of flat planes and drawn rings, with almost no ambient shadow. Depth comes from three paper tones stacked inside umber and sage frames, and from concentric `box-shadow` rings that reveal parchment between the sage border and the madder ring. Real blur is reserved for transient notices that float above the page, and one inset shadow makes the Recently opened flap read as folded paper.

### Shadow Vocabulary

- **Jar Label Ring** (`box-shadow: 0 0 0 4px #f6f1e6, 0 0 0 6px #6f7c5a`): the outer ring that makes every library entry and every step label a pasted label. Pairs with a 3px sage border and a 16px radius.
- **Stopped Step Ring** (`box-shadow: 0 0 0 4px #f6f1e6, 0 0 0 6px #6f7c5a, 0 0 0 11px #a24f3f`): adds a madder outer ring to the step the cook stopped on, so the marker survives a return visit.
- **Fold Inset** (`box-shadow: inset 0 16px 18px -14px #9d784c66`): the soft crease at the top of the Recently opened paper.
- **Nav Notice** (`box-shadow: 0 6px 22px #2e211922`): the fixed message strip above the phone bottom bar.
- **Primary Bevel** (`box-shadow: inset 0 0 0 3px #a24f3f, inset 0 0 0 4px #f6f1e6`): the paper hairline inset inside the madder Start cooking fill. A frame drawn inward rather than a glow.

### Named Rules

**The Drawn Ring Rule.** Labels and states are drawn with concentric rings that show the parchment between them. Never replace a ring with a blurred drop shadow.

**The Flat-By-Default Rule.** Surfaces are flat at rest. A blurred shadow appears only on a transient notice that floats above the page, and the folded flap's crease is inset rather than cast.

## Shapes

Corners are small and functional, except where a label is meant to look pasted. Controls, buttons and the Serves label take 4px. Fields, panels and the written-ingredient box take 6px. The jar label is the one generous shape at 16px, with 12px diamonds rotated 45 degrees pinned at each pointed end, a 3px sage border and the ring outside it. The Under 30 minutes track is a 20px pill with a 16px round knob.

Frames are drawn in umber or sage, never in a neutral grey. Small controls carry 1.5px, fields and panels 2px, the jar label 3px, and the masthead's madder rule is 4px. Rules inside text are 1px. Nothing is clipped, and nothing floats free of a frame except running text.

**The Two-Radius Rule.** Anything that holds or does something takes 4px or 6px. Only a jar label takes 16px. A new surface that wants a large radius is asking to be a label, so draw it as one.

## Components

### Buttons

Buttons feel pressed and printed rather than raised: small caps, a visible frame, and no gradient.

- **Shape:** 4px radius (4px), 1.5px current-colour border, 46px minimum height.
- **Primary, Add recipe:** madder fill, clean paper text, 8px by 18px padding. Hover darkens to #893e31.
- **Primary, Start cooking:** full width, 56px minimum height, 22px small caps with 0.04em tracking, and the paper hairline inset 4px from the edge.
- **Secondary, Import:** transparent fill, parchment text on the masthead, 1.5px current-colour border. Hover adds a 6% white wash (`#ffffff15`).
- **Step navigation:** clean paper fill, umber frame, 42px minimum height, 19px Fell small caps, centred in a sticky strip. Disabled state drops to 50% opacity.
- **Hover / Focus:** the global focus ring is 2px madder at 5px offset. Buttons do not move, scale or lift on hover, except the pressed state that scales to 0.98 on the legacy vintage surface.

### Cards / Containers

- **Jar label (signature):** the library entry and the step's ingredient label. 3px sage border, 16px radius, clean paper fill, the sage ring outside, and the two rotated diamonds at the pointed ends. The step version carries a 44px madder italic number at its left.
- **Ingredient panel:** 1.5px umber border, 6px radius, old panel fill, 6px by 12px padding. Rows are a three-column grid of 56px engraved mark, name and right-aligned amount, separated by #dcc8ad hairlines, with tabular figures on amounts.
- **Recently opened flap:** 2px umber frame on old panel, a 68px summary row in Fell small caps, and a clean paper body revealed beneath with the fold inset and a 28px gradient corner cut at the bottom left.
- **Internal padding:** 16px for the flap, 10px by 18px for a library label, 12px by 16px for a step label.

### Inputs / Fields

- **Search:** clean paper fill, 2px umber border, 6px radius, 88px minimum height, with a 24px stroked magnifier at the left and a 21px label above a 17px field. Placeholder is #78624e at full opacity.
- **Switch:** 46px by 26px track, 2px umber border, 20px radius, 16px umber knob. Checked fills the track sage and slides the knob 20px.
- **Focus:** the search box lifts to a 2px madder outline at 4px offset through `:focus-within`, and the inner field drops its own outline. The switch does the same on `:focus-visible`.
- **Disabled:** there is no disabled field style. A field that cannot be used is replaced by an italic umber sentence.

### Navigation

The masthead navigation is Fell small caps at 21px, parchment on deep sage, with 28px gaps. The current destination takes a 3px parchment underline. Destinations that are not built render as buttons with `aria-disabled`, 80% opacity, a dotted underline and a help cursor, and they raise a dismissible notice rather than navigating. Below 900px the same links become a fixed bottom bar, space-around, 16px, 46px targets, on the same deep sage with a 2px umber top rule.

Import and Add recipe are commands, not navigation. On desktop they sit at the far right of the masthead; on phone they appear side by side under the search field with equal width.

### Import and Its Review

Both screens are the recipe page's 760px column. Fields are clean paper with a 2px umber frame, a 6px radius and a Fell small-caps label above; the ingredient and preparation boxes grow with their text and never scroll inside. Keep is madder, Discard is clean paper in an umber frame. A problem is a madder-framed clean paper box, and Left out is an old panel fold with a count.

### Read Controls and Servings

The recipe page shows a static "Serves N" label in clean paper with a 4px radius and 19px Fell small caps. The locked sketch's servings stepper and US/Metric switch are not built and are deferred to JUL-436, so amounts render in the units and quantities the recipe writes them in. A written household recipe shows the facts it has in the same labels ("Serves 4", "45 min") with a link to its source below, and an umber sentence saying servings, timing and conversions are unavailable only when it has none.

**The Label Carries The Step Rule.** Every linked step shows its own ingredients and amounts in the jar label above its instruction. Never move step ingredients into a left column or a separate list, and never remove the repetition.

**The Written Word Stays Written Rule.** A recipe stored as written keeps its ingredient text and its step text exactly as authored. Only linked demonstration recipes carry per-step amounts. Do not invent a conversion for a written recipe to make the two cases look alike.

### Engraved Marks

Four rasters ship, all as engraved marks, and none of them are photographs or generated images. Their origins are recorded in `public/apothecary/SOURCES.md` and every new raster must be added there first.

- **Masthead lockup** (`public/apothecary/julia-logo.png`): the cream-on-sage Julia logo, 80px tall on desktop, 62px in the compressed band and 52px on phone, aspect ratio preserved. Solid deep sage sits behind it. It is never placed on parchment and never recoloured.
- **Basket** (`public/apothecary/basket.png`): the engraved basket that marks an ingredient. 56px in the full ingredient panel and 44px on phone, and 36px as the bullet before a written ingredient. Always `mix-blend-mode: multiply` so the parchment shows through.
- **Install icons** (`app/icon.png`, `app/icon1.png`): the same locked tab icon at 192px and 512px for the manifest and the home-screen install. They never appear inside a page.
- **Spare mark** (`public/apothecary/julia-tab-icon.png`): the browser-tab and manifest source, kept beside the other two in `public/apothecary/`.

## Do's and Don'ts

### Do:

- **Do** keep the parchment, clean paper and old panel tones as the only large fills, and put every frame in umber or sage.
- **Do** reserve madder for actions, step numbers, letter heads and the stopped marker, at no more than a handful of places per screen.
- **Do** draw jar labels with the sage border, the 4px parchment gap and the 6px sage ring, plus the two pointed ends.
- **Do** set every read sentence in Libre Caslon Text at 17px or larger, and keep cook-mode instructions at 20px.
- **Do** use the deep sage #667253 for the masthead and the phone bar so cream text clears contrast, and keep #6f7c5a for lines and rings.
- **Do** keep one centred column on the library, with the A to Z strip in its own reserved gutter on phone.
- **Do** render amounts right-aligned with `font-variant-numeric: tabular-nums`, exactly as the recipe writes them.
- **Except on the shopping list**, where the amount follows the item's name in the text, in umber, 17px and not bold.
- **Do** add any new raster to `public/apothecary/SOURCES.md` in the same commit, with its origin and any resizing.

### Don't:

- **Don't** put a photograph, a generated illustration or a dark panel anywhere in the world.
- **Don't** introduce a second saturated accent, a blue, a pink or a forest-green-with-terracotta pairing.
- **Don't** use a blurred drop shadow on a label, panel or button. Rings and paper tones carry depth.
- **Don't** box a library entry as an interface card or lay entries out in a grid. An entry is a pasted jar label in the one column.
- **Don't** reuse IM Fell English for body copy, or set a long paragraph in small caps.
- **Don't** build a servings stepper or a US/Metric switch before JUL-436 lands. The current contract is a static Serves label and amounts as written.
- **Don't** give a written household recipe synthetic per-step amounts. The linked-step treatment belongs to linked demonstration recipes only.
- **Don't** extend the earlier `--vintage-*` tokens with apothecary work. They survive on the manual-entry surface and are not this system.

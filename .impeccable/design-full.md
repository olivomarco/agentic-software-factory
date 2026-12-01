---
name: Todo
description: A small todo app that gives the agentic software factory real work to do.
colors:
  violet: "#6540d6"
  violet-deep: "#4d2bb6"
  magenta: "#bb245e"
  magenta-deep: "#9b184a"
  overdue-red: "#b00020"
  ink: "#291d40"
  muted-ink: "#6b627a"
  field-border: "#8170a6"
  paper: "#ffffff"
  wash-lilac: "#eee5ff"
  wash-mint: "#ddf8f3"
  night: "#120c20"
  night-card: "#1e1633"
  night-ink: "#f1ebff"
  night-muted: "#b8aecb"
  night-border: "#a595cc"
  night-violet: "#cfbfff"
  night-overdue: "#ff9aab"
typography:
  headline:
    fontFamily: "system-ui, sans-serif"
    fontSize: "2rem"
    fontWeight: 700
  body:
    fontFamily: "system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
  label:
    fontFamily: "system-ui, sans-serif"
    fontSize: "0.85rem"
    fontWeight: 400
rounded:
  sm: "6px"
  md: "8px"
spacing:
  xs: "0.25rem"
  sm: "0.5rem"
  lg: "1.5rem"
  xl: "3rem"
components:
  button-primary:
    backgroundColor: "{colors.violet}"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "0.5rem 0.8rem"
  button-primary-hover:
    backgroundColor: "{colors.violet-deep}"
  button-delete:
    backgroundColor: "{colors.magenta}"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "0.5rem 0.8rem"
  button-delete-hover:
    backgroundColor: "{colors.magenta-deep}"
  input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0.5rem"
  card:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.md}"
    padding: "1.5rem"
    width: "480px"
---

# Design System: Todo

## Overview

**Creative North Star: "The Pocket Checklist"**

One narrow card holds the whole app: title, a single-line add form, the list and
a summary. The card sits on a soft lilac-to-mint wash and has a violet strip
along its top edge. Everything a person needs is visible at once, with no
navigation and no secondary screens.

The style is plain and friendly: system font, solid colour buttons, gently
rounded corners. Colour marks action and state only: violet for doing, magenta
for removing, red for overdue. Both themes carry the same structure.

**Key Characteristics:**

- One centred card, 480px wide at most.
- Violet is the action colour; magenta is reserved for delete.
- Light and dark themes with the same layout.
- System font only; no web fonts.

## Colors

A violet-led palette on a pale wash, with a near-black violet ink for text.

### Primary

- **Violet** (`violet`): add, theme toggle and checkboxes; also the card's top
  strip. **Violet Deep** (`violet-deep`) is its hover state, the heading colour
  and the light-theme focus outline.

### Secondary

- **Magenta** (`magenta`): the Delete button only. **Magenta Deep**
  (`magenta-deep`) on hover.

### Tertiary

- **Overdue Red** (`overdue-red`, dark theme `night-overdue`): the due date of
  an overdue todo, in semibold.

### Neutral

- **Ink** (`ink`): body text. **Muted Ink** (`muted-ink`): completed todos.
- **Paper** (`paper`): the card. **Field Border** (`field-border`): input outlines.
- **Lilac and Mint Wash** (`wash-lilac` to `wash-mint`): the page background,
  a fixed 135° gradient.
- Dark theme: **Night** page, **Night Card**, **Night Ink** text, **Night
  Muted** for completed todos, **Night Border** for inputs, **Night Violet** for
  the heading and focus outline.

### Named Rules

**The Delete Is Magenta Rule.** Magenta means "remove". Never use it for any
other action, and never style Delete in violet.

**The AA Both Ways Rule.** Every text and background pair meets 4.5:1 in both
themes; a new colour needs its dark-theme counterpart in the same change.

## Typography

**Body Font:** system-ui (with sans-serif)

**Character:** the platform's own font, so the app feels native on every device.

### Hierarchy

- **Headline** (700, 2rem): the "Todo" title, in Violet Deep.
- **Body** (400, 1rem): todo titles, inputs and buttons. Buttons are semibold (600).
- **Label** (400, 0.85rem): due dates.

## Layout

The card is centred with a 3rem top margin and 1.5rem padding. The header
places the title and theme toggle at opposite ends. The add form is a wrapping
flex row with a 0.5rem gap: the title field grows, and the due date and Add
button wrap below it on narrow screens. Each todo is a flex row (checkbox,
title, due date, Delete) with a 0.5rem gap; the title takes the free space.

## Elevation & Depth

One level of depth: the card lifts off the wash with a soft violet-tinted shadow
(`0 8px 24px #4424771a`). Nothing else casts a shadow. In the dark theme the
shadow is removed and the card is set apart by its lighter fill.

## Shapes

Gently rounded: 6px on buttons and inputs, 8px on the card. The card's top
edge is a straight 4px violet strip.

## Components

### Buttons

- **Shape:** gently rounded (6px), no visible border.
- **Primary:** Violet fill, white semibold text, `0.5rem 0.8rem` padding. Used
  for Add and the theme toggle.
- **Delete:** Magenta fill, white text, on every todo row.
- **Hover / Focus:** the fill darkens to its Deep variant on hover; keyboard
  focus shows a 2px outline offset by 2px (Violet Deep, or Night Violet in dark).

### Cards / Containers

- **Corner Style:** 8px.
- **Background:** Paper (Night Card in dark).
- **Shadow Strategy:** the single shadow in Elevation & Depth.
- **Border:** 4px Violet strip on top only.
- **Internal Padding:** 1.5rem.

### Inputs / Fields

- **Style:** 1px Field Border outline, 6px radius, 0.5rem padding.
- **Focus:** the same 2px outline as buttons.
- **Due date:** a native date input with a visible "Due date (optional)" label.

### Todo Row

Checkbox (Violet accent), title, due date in the Label size, Delete button.
Completed titles are struck through in Muted Ink; overdue rows colour the due
date Overdue Red.

## Do's and Don'ts

### Do:

- **Do** keep every control labelled with visible text or an accessible name.
- **Do** add the dark-theme value for any colour you introduce.
- **Do** keep the 2px focus outline on every new interactive element.

### Don't:

- **Don't** add web fonts or icon libraries; the project has no dependencies.
- **Don't** use magenta for anything except removing.
- **Don't** add shadows beyond the card's.

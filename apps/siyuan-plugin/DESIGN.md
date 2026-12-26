---
name: Another Graph
description: A compact graph workbench for exploring local SiYuan notes.
colors:
  paper-white: "#ffffff"
  ink-gray: "#1e1e1e"
  ink-surface: "#2b2d30"
  soft-white: "#dadada"
  soft-paper: "#f5f6f8"
  muted-ink: "#59616d"
  muted-paper: "#abb1ba"
  paper-border: "#e0e4ea"
  ink-border: "#42454a"
  primary-light: "#426bbc"
  primary-dark: "#5074c0"
  action-light: "#355b9f"
  action-dark: "#a0bff2"
  destructive-light: "#af3026"
  destructive-dark: "#ff9b93"
  chosen-surface: "#122737"
  chosen-border: "#c1e5f1"
  chosen-text: "#effaff"
  spotlight-surface: "#332818"
  spotlight-border: "#e5b777"
  spotlight-text: "#ffe0af"
typography:
  body:
    fontFamily: 'var(--host-font, "Geist Variable", sans-serif)'
    fontSize: "13px"
    lineHeight: "1.5"
  title:
    fontFamily: 'var(--host-font, "Geist Variable", sans-serif)'
    fontSize: "14px"
    fontWeight: 500
    lineHeight: "1.375"
  control:
    fontFamily: 'var(--host-font, "Geist Variable", sans-serif)'
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "20px"
  compact-control:
    fontFamily: 'var(--host-font, "Geist Variable", sans-serif)'
    fontSize: "13px"
    fontWeight: 400
  label:
    fontFamily: 'var(--host-font, "Geist Variable", sans-serif)'
    fontSize: "12px"
    lineHeight: "16px"
  summary:
    fontFamily: 'var(--host-font, "Geist Variable", sans-serif)'
    fontSize: "12px"
    lineHeight: "1.5"
rounded:
  xs: "0.25rem"
  sm: "0.25rem"
  md: "0.25rem"
  lg: "0.3125rem"
  xl: "0.375rem"
spacing:
  1: "4px"
  2: "8px"
  2.5: "10px"
  3: "12px"
  4: "16px"
components:
  button-primary-light:
    backgroundColor: "{colors.primary-light}"
    textColor: "{colors.paper-white}"
    typography: "{typography.control}"
    rounded: "{rounded.lg}"
    height: "32px"
    padding: "0 10px"
  button-primary-dark:
    backgroundColor: "{colors.primary-dark}"
    textColor: "{colors.paper-white}"
    typography: "{typography.control}"
    rounded: "{rounded.lg}"
    height: "32px"
    padding: "0 10px"
  card-light:
    backgroundColor: "{colors.paper-white}"
    textColor: "{colors.ink-gray}"
    rounded: "0"
    padding: "12px"
  card-dark:
    backgroundColor: "{colors.ink-gray}"
    textColor: "{colors.soft-white}"
    rounded: "0"
    padding: "12px"
  chosen-label:
    backgroundColor: "{colors.chosen-surface}"
    textColor: "{colors.chosen-text}"
    height: "auto"
    padding: "3px 6px"
---

# Design System: Another Graph

## Overview

Follow the SiYuan desktop workbench. Keep the toolbar, graph, side panels and
status bar on the same background. Use thin dividers, compact controls, muted
secondary text and the host's primary color for selected tools. Compose the
existing Base UI Nova primitives with Lucide icons.

## Colors

The same-origin iframe reads a small set of SiYuan theme properties and the
computed host font through `src/adapters/siyuan/bridge/theme.ts`. The colors
above are Daylight and Midnight defaults. The standalone preview uses Midnight.
Use the primary fill for actions, primary text on the lightest primary tint for
selected tools, and the surface color for input fields and row hover.

### Graph semantics

The renderer receives the resolved background color. Preserve the separate
cyan selection, amber discovery and search highlights in both themes.
Node palettes live in `src/workbench/presentation/palette.ts` and
`node-colors.ts`. Keep the renderer attribution visible beside inspection.

## Typography

Use the host font, with bundled Geist Variable and sans-serif as fallbacks.
Toolbar controls and body copy use 13px. List titles use 14px. Metadata,
counts and the status bar use 12px. Truncate long titles or wrap them within
the panel. Keep numeric counts aligned with tabular figures.

**The Content Integrity Rule.** Localize interface copy while preserving note
titles, source passages and user-authored preset names.

## Layout

The toolbar starts with separate filter and preset actions, followed by
flexible search, neighborhood controls, layout, dimension, legend and graph
actions. Tools wrap in keyboard order. Below 1024px, the first group takes a
full row. The status bar holds graph counts, selection and canvas actions.
Gesture help appears when there is room.

The right inspector covers 304px of the stage without resizing the graph.
Below 760px it uses up to 48% of the width, capped at 300px. Expanding filters
at these widths temporarily hides the inspector. Below 440px inspection uses
the lower half of the stage and clears the collapsed category rail.

The filter editor overlays the left of the graph below the toolbar. Its
category rail combines icons with vertical labels, retains drafts while
switching categories and supports collapse. Fixed actions accompany a
scrollable content area. Search, legend and preset popovers size against the
available viewport. Anchor results to the search field, the legend to its button
and presets to the left edge of the canvas. Mount the filter sheet in the graph
stage. When exclusion or grouping drafts are pending, Close, Back and Escape
ask whether to discard them. Cancel retains the editor and restores focus.
Discard completes the requested exit. Preserve applied filters and unsaved
preset changes.

## Elevation and shape

Inspectors and filter panels use solid, square-edged surfaces with a single
divider. Use a fine border and a small shadow for floating menus. Keep controls
at 4–5px corner radii. Reserve circles for graph symbols and slider handles.
Settings tabs use a blue underline. Keep high-frequency hover feedback immediate.

## Components

### Buttons and segmented controls

Use the toolbar variant for compact icon actions with highlighted open states.
Ordinary actions are 32px high, compact ones 28px and status actions 24px.
Direction, layout and dimension choices use separate borderless toggles.
The filter button opens the editor. Its chevron opens the preset menu. Leave
the toolbar available while editing. Switching to presets checks for unapplied
changes. Collapsing the editor preserves drafts.

### Switches

Switches use a 36×20px track and 16px thumb. The small size uses 28×16px and
12px. Checked switches use a solid active track and a light thumb. Disabled-state
controls have reduced opacity. Unchecked switches use a neutral
track, visible border and quieter gray thumb. Thumb position and surface both
communicate state. Dedicated semantic switch tokens use the host primary color
in light and dark themes. Thumb movement takes 150ms and respects reduced motion.
Color changes are immediate, including theme changes.

### Inputs

Use a quiet filled surface with a primary focus border. Search uses the
input-group primitives and sizes its popover to the result list up to the
available height. Show the full match count, a visible range and 50 rows per
page. A query change returns to the first page. Allow entering a native ID or
using an inspected native node for scope. Show the active source beside the
field. Synthetic source-opening fallbacks cannot set the scope.

### Cards, inspectors and evidence

Use flat sections with fine separators. Keep the title and close control
above scrollable details. Relation rows show a type icon, title, relationship
and optional context. Keep preview anchors on the source titles.

### Badges and feedback

Badges are 20px high, with compact text and 4px corners. Use quiet text for counts
and scope. Reserve destructive variants for problems.
Unapplied local rules and applied-but-unsaved preset changes remain distinct:
category badges say Not applied; preset badges say Preset not saved. The save area
explains that only applied filters are saved, without applying local drafts.
Loading uses text with a spinner, acquisition issues use a reopenable diagnostic
entry, and short action feedback uses the existing toast component.

### Popovers, dialogs and sheets

Use compact popovers and a separate close control for dialogs. Sheets keep
scrolling content between the title and fixed actions.

### Graph labels

Ordinary labels use the canvas surface and truncate at their current maximum
width. Chosen labels remain in a separate overlay so normal density limits do
not remove them; they can wrap and accept pointer interaction. Spotlight
labels use their separate amber roles. Keep label drag behavior intact.

## Do's and Don'ts

### Do

- Do keep React presentation in Tailwind utilities, shared variants and semantic
  theme tokens. Keep only base resets and documented library/cross-portal bridges
  in global layered CSS; renderer styles remain inside their adapter.
- Do use the existing semantic theme roles and component variants for ordinary controls.
- Do keep graph state meanings distinct when changing appearance.
- Do use the existing compact control scale and readable localized labels.
- Do preserve overlay inspection and the filter rail's collapse/draft behavior.

### Don't

- Don't use graph node colors as a new interface brand palette.
- Don't stack backdrop filters or translucent cards inside an overlay surface.
- Don't copy note titles or private workspace content into public design examples.
- Don't turn current layout defects or nested evidence cards into prescribed reusable patterns.

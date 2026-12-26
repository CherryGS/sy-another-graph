# Another Graph · Settings and limits

[简体中文](user-guide_zh_CN.md) · [Features](../README.md) · [Mouse and keyboard](mouse-keyboard.md)

## Scope and presets

In **Filter → Scope**, choose a notebook and optionally enter a full document or block ID. When inspecting a SiYuan document or block, you can also select **Use inspected node as scope**. Clear the ID to return to the selected notebook.

**Include child documents** brings descendants into scope. **Relationships → Containment** controls the links between parents and children. Increasing neighborhood depth leaves the scope unchanged.

![Notebook, scope ID and child document settings in the filter sidebar](images/user-guide/scope-en.jpg)

| Setting or status               | When changes take effect                                                                                                                                                     |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scope and relationship switches | Changes apply immediately.                                                                                                                                                   |
| Not applied                     | Exclusion text, set names and matching rules remain drafts until you click **Apply exclusions** or **Apply set**. Switching categories or collapsing the panel keeps drafts. |
| Preset not saved                | Changes are active. **Update preset** replaces the current preset. **Save as preset** creates a copy. Both save only applied settings.                                       |

The arrow next to **Filter** opens the menu for switching, creating, duplicating, renaming and deleting presets. Deleting a preset leaves notes intact. Click **Undo** in the notification to restore a deleted preset.

## Document exclusions

Steps in **Filter → Exclude** run from top to bottom. Drag a handle or focus it and press ↑ / ↓ to reorder the steps.

| Step                  | What it removes                                                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Document content only | Matching documents and their internal blocks. Child documents remain.                                            |
| Entire subtrees       | Matching documents and all descendants.                                                                          |
| Empty documents       | Documents without body content. Child documents remain. Images, attachments, code and formulas count as content. |

The first two steps accept one full ID, title fragment or `/regex/` per line. For example, `/^Archive$/` matches the entire title, while `Archive` also matches Photo Archive. Text and regex matching ignore case. Escape a literal leading slash or backslash with a backslash. Both steps include descendant blocks when given a block ID.

**View details** distinguishes new exclusions, earlier exclusions and nodes kept for connectivity. By default, the empty-document step preserves nodes needed to maintain connections through enabled references, containment and database relationships. It ignores text mentions.

**Compare all steps** previews the combined effect of the draft. A link between two documents may lose some references and remain visible. Review lost relationships, fewer records, reduced weights and newly hidden isolated nodes separately.

![Combined exclusion impact with a list of affected documents](images/user-guide/exclusions-en.jpg)

## Grouping and sets

**Filter → Grouping → Communities** groups nodes by their connections. Group attraction controls how closely members cluster in the force layout. Setting it to zero keeps group assignments. In 2D, you can display group regions. Resume a paused layout to see nodes move.

![Group attraction, group regions and community resolution settings](images/user-guide/grouping-en.jpg)

In **Sets** mode, each node belongs to the first enabled set with a matching rule. Any rule in the set can match. Reorder sets to change priority. Presets save the grouping mode, rules, switches and order.

- A document or block ID includes that node and its descendants.
- A database or entry ID matches only that object.
- Title fragments and regular expressions match individual nodes.

## Text mentions

**Filter → Mentions** offers **All in scope** and **Selected nodes**. In the latter mode, selecting a document includes mentions in its text. Selecting a block includes its incoming and outgoing mentions. The plugin matches document titles, names and individual aliases, flags ambiguous targets and counts each occurrence once per displayed destination.

![Matched name and source paragraph in the text mention inspector](images/user-guide/mentions-en.jpg)

Mention exclusions accept one complete phrase or regular expression per line. For example, `/^\d{2}$/` excludes two-digit names. **Apply exclusions** affects name matching only. Nodes and explicit references remain intact. The preview may include candidates outside the current scope. Excluding a longer name can reveal shorter matches. Check the relationship impact of applied exclusions for actual changes.

## Build a graph from search results

Click **Graph all results** in SiYuan’s search tab or dialog. Click again while reading to cancel. A temporary graph starts with all node types and containment enabled. **Refresh graph** reloads data for the original match IDs. To include new matches, run the search and build the graph again. Each new search graph replaces the previous temporary scope.

If pagination is incomplete or the total changes, narrow the scope or select a single block type and try again. Semantic search, encrypted notebook searches and SQL that cannot paginate reliably are unsupported.

## Selection and paths

**Shift-click** to add or remove starting nodes. In multi-select mode, an ordinary click changes only the inspector, even with one starting node left. Click **Clear selection** or **Shift-double-click** the background to return to single selection.

A path starts at the node in the inspector. Changing or clearing the selection or adjusting neighborhood depth keeps the path in view. Click **×** beside the step count to clear it. The graph checks the path again when direction or connections change. If no path exists, check the scope, direction and enabled relationships. If computation fails, wait for source and mention updates to finish and click **Retry path**.

## Appearance and positions

In **Graph settings**, node size defaults to the number of distinct neighbors. Repeated references to one note count as one neighbor. Other options include degree and uniform size. Colors can distinguish types, notebooks or branches. Link width scales separately by relationship type. Containment keeps its base width.

![Node colors, node sizes, label density and link settings](images/user-guide/appearance-en.jpg)

The force layout remembers positions of temporarily filtered nodes for the session. Right-click a node or label and select **Pin position** to save its position across presets and restarts in the same workspace. Clearing the selection keeps manual pins.

## Troubleshooting

| Symptom                            | First check                                                                                                                                                                              |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A note or block is missing         | Click **Inspect** at the bottom of the filter sidebar. Enter the full ID to trace scope, exclusions, type and visibility. Add a target ID to compare original and displayed connections. |
| A node with a self-loop disappears | A self-loop alone counts as isolated. Turn off **Hide isolated nodes**. Eligible selected and manually pinned nodes remain visible.                                                      |
| Recent edits are missing           | Wait for SiYuan to index them and click **Refresh graph**. Open any notice at the lower left to check affected objects, sources and truncation.                                          |
| Pins failed to load or save        | Retry an initial load. After a failed save, edits remain in the window. Confirming **Reload pins** replaces unsaved changes with the workspace copy.                                     |
| Graph computation stops            | The engine attempts one automatic recovery after failure or a stall. If the error persists, follow the retry prompt or narrow the scope.                                                 |

## Requirements and limits

The runtime must support WebAssembly exception handling. Large-graph performance depends on the data, hardware and layout.

| Feature             | Limits                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Document exclusions | 2,000 rules across both text groups, including up to 128 regexes. 256 characters per rule. 10 seconds for regex matching. |
| Mention exclusions  | 2,000 phrases and 128 regexes. 256 characters per entry. 10 seconds for regex preparation.                                |
| Custom sets         | 50 sets per preset, 2,000 rules and 128 regexes in total. 10 seconds for matching.                                        |
| Search graph        | 500,000 matches, 10,000 pages and two minutes per search.                                                                 |

See [filtering and projection](filtering-pipeline.md) for processing order. See [LICENSE](../LICENSE) and [NOTICE](../NOTICE.md) for terms. The graph retains [Cosmograph](https://cosmograph.app/) attribution.

# Another Graph user guide

[简体中文](user-guide_zh_CN.md) · [Overview](../README.md) · [Mouse & keyboard](mouse-keyboard.md)

To check a citation, [open the source paragraphs](#why-one-link-has-two-records). To work on one project, [set a scope and save a preset](#scope-and-presets). If you already found the material in SiYuan, [build a graph from the search results](#build-a-graph-from-search-results).

## Try it with three notes

Install and enable Another Graph in the marketplace in desktop SiYuan **3.8.3+**. Click the toolbar icon or press **Alt + Shift + G** (**Option + Shift + G** on macOS). To start at a particular document or block, choose **View in graph** from its context menu in the document tree, on the document title or on the block.

The screenshots follow 22 English documents under City Walk in a SiYuan 3.9.1 test workspace. To try the main example yourself, create three documents in the same scope and insert SiYuan block references.

| Document        | What to write                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------- |
| Old Pier        | Describe the place.                                                                                            |
| Riverside Trail | Insert references to Old Pier and Route Plan.                                                                  |
| Route Plan      | Write two paragraphs, one for the morning walk and one for the return trip. Reference Riverside Trail in each. |

Choose **Filter → Display → Documents only**. Enable block references and turn off containment and text mentions. In graph search, select **Route Plan** and clear the query. Set the neighborhood to **3** hops and choose **Both ways**.

![Route Plan with one outgoing and six incoming relationships](../apps/siyuan-plugin/public/preview.jpg)

The inspector lists direct connections. The canvas also highlights notes reachable through intermediate nodes. Reduce the depth to **1** to dim more distant notes. You can still find them by title or ID in graph search. Results cover visible nodes, with 50 per page. A new query returns to page one. Press ↓ to enter the list, Enter to choose and Esc to close the list.

## Why one link has two records

Under **Outgoing relationships** for Route Plan, click **Riverside Trail**. Both paragraphs point to the same document, so the inspector shows **two records** for one outgoing reference link. Expand the reverse direction to see where Riverside Trail refers back to Route Plan.

![Two source paragraphs for the morning walk and the return trip, grouped by direction](images/user-guide/evidence-en.jpg)

Hover a previewable entry to read the passage. Open its source to return to SiYuan. Where lines overlap on the canvas, hover to separate them and click to hold the pair open. Check the direction and relationship type, then close the inspector to release it.

- **Block references** point from the citing block to its target. In document view a document can represent several blocks. Enable the relevant block types for paragraph-level detail.
- **Containment** uses dashed lines for documents, child documents and blocks. **Database relationships** connect databases, entries and related content. Check their endpoints in the inspector.
- **Text mentions** use dotted lines for possible name matches. Enable them separately and read the source before drawing conclusions.

## Trace a path between notes

1. Click **Route Plan** to open its inspector. Choose **Along arrows** or **Both ways**.
2. Expand **Path finder**, enter the full title **Old Pier** or an exact ID, and click **Find path**. When titles repeat, check the locations and choose a destination.
3. Follow **Route Plan → Riverside Trail → Old Pier**. The first link counts as one step even though it has two references.

![The two-step path to Old Pier extends beyond the highlighted one-hop neighborhood](../apps/siyuan-plugin/public/screenshots/path.jpg)

The path starts at the **document or block you are inspecting**. In multi-select mode you can inspect another node to start there. Changing or clearing the selection and changing neighborhood depth leave the path in place. Click **×** beside the step count to clear it separately.

The graph checks the path again when direction or connections change. If there is no path, check both endpoints, the direction and the enabled relationships. A calculation failure offers **Retry path**. Wait for pending text mentions or source updates to finish before searching.

## Compare distances from several starting points

Click a node to select and inspect it. **Shift-click** to add or remove starting nodes. Once you enter multi-select mode, an ordinary click changes the inspector only, even if one starting node remains. Use **Clear selection** in the bottom bar or **Shift-double-click** the background to return to single selection.

| Direction      | First hop from Route Plan                                    |
| -------------- | ------------------------------------------------------------ |
| Along arrows   | Riverside Trail, which the plan cites.                       |
| Against arrows | Notes citing the plan, including Packing List and Rain Plan. |
| Both ways      | Neighbors in either direction.                               |

Switch to **Layered**. Starting nodes occupy layer zero. Read left to right by the fewest hops from the nearest starting node. Unreachable nodes sit separately on the right. Neighborhood depth controls only the highlight.

![Hop layers from Route Plan through Riverside Trail to Old Pier](../apps/siyuan-plugin/public/screenshots/layered.jpg)

After dragging nodes, use **Rearrange layers and fit** to restore the layout. Switching back to **Force** restores its running or paused state. Drag the background to pan in 2D or orbit in 3D. Hold Space while dragging to pan in either view. Zoom in with the wheel to read crowded labels.

## Scope and presets

Click the text portion of **Filter** and open **Scope**. Choose a notebook, then enter a complete document or block ID. Alternatively, inspect a native document or block and click **Use inspected node as scope**. Clear the ID to return to the whole selected notebook.

![City Walk as scope with child documents included and Route Plan open for inspection](images/user-guide/scope-en.jpg)

The example uses City Walk in the 图谱示例 · City Walk notebook with **Include child documents** on. This makes descendants eligible. To draw parent-child links, also enable containment under **Relationships**. Extra hops cannot bring in notes outside the scope.

### Apply rules before saving

1. Scope and relationship switches take effect directly. For exclusion text, set names and matching rules, use **Apply exclusions** or **Apply set**.
2. **Not applied** marks a draft. Changing categories or collapsing the editor keeps drafts. When closing, choose whether to continue editing or discard them.
3. **Preset not saved** marks active changes. Use **Update preset** to keep them in this preset or **Save as preset** to make a separate copy. Both save only applied settings.

The arrow next to Filter opens the preset menu. Switch, create, duplicate, rename or delete a preset here. Deleting a preset leaves notes intact. Use **Undo** in the notification to recover a deleted preset. On narrow screens, expanding the filter editor hides the inspector temporarily. Collapse it to return to the same object.

## Check the effect of excluding an archive

Open **Filter → Exclude → Entire subtrees**, enter **Archive** and click **Compare all steps**. The preview shows that Archive, Last Year and Old Fares would disappear. Review the lost connections and records before applying the draft.

![Document exclusion impact with the archive and its two children](images/user-guide/exclusions-en.jpg)

| Goal                                                    | Choose                                                                                       |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Hide the Archive heading document but keep its children | **Document content only** removes the document and its internal blocks.                      |
| Leave out the whole branch                              | **Entire subtrees** removes matches and all descendants.                                     |
| Hide blank documents such as Inbox                      | **Empty documents** keeps children. Images, attachments, code and formulas count as content. |

Enter one full ID, title fragment or `/regex/` per line. For example, `/^Archive$/` matches the entire title while `Archive` also matches Photo Archive. Text and regex matching ignore case. Escape a literal leading slash or backslash with a backslash. Both text-based steps include descendant blocks when you supply a block ID.

Steps run from top to bottom. Drag a handle or focus it and press ↑ / ↓ to reorder. **View details** separates newly removed nodes from previous exclusions and nodes retained for connectivity. By default, the empty-document step preserves necessary connections using enabled references, containment and database relationships. Text mentions do not participate.

**Compare all steps** compares the scope before exclusions with the complete draft. Removing a paragraph can reduce the weight of a link while leaving both documents connected. Check lost relationships, fewer reference records, reduced weights and newly hidden isolates separately.

## Bring related notes together

Choose **Filter → Grouping → Communities**. Resume the force layout and adjust group attraction. Enable group regions in 2D to see the boundaries. Nodes retain their colors and connections.

![Five available groups with community regions in 2D](images/user-guide/grouping-en.jpg)

For your own categories, choose **Sets**. Create Waterfront, enter `/^(Old Pier|Riverside Trail)$/` and apply it. Create Transport with Old Pier and Ferry Times on separate lines. Transport matches two nodes but receives only one because Waterfront already owns Old Pier. Move Transport to the top to change the assignment.

Rules within a set combine their matches. Native IDs include descendants, database and entry IDs match exactly, and title fragments and regexes apply to individual nodes. The first enabled matching set wins. Setting attraction to zero keeps assignments. Save the preset to keep the grouping mode, rules, switches and order.

## Find a place mentioned in prose

Field Notes says “Look for flood marks on the steps of the Old Pier.” The place name appears as plain text. Choose **Filter → Mentions → All in scope** and open the outgoing Old Pier relationship from Field Notes to check the matching phrase and paragraph.

![Field Notes mentions Old Pier in plain text, with the matching sentence in the inspector](images/user-guide/mentions-en.jpg)

For a smaller set, use **Selected nodes**. Selecting a document includes mentions in it. Selecting a block includes its incoming and outgoing mentions. Matching uses document titles, names and individual aliases. Ambiguous targets are marked. A single occurrence counts once per displayed destination.

Exclude common names with one complete phrase or regex per line. For example, `/^\d{2}$/` excludes two-digit names. Click **Apply exclusions**. Nodes and explicit references remain intact. The name preview can include candidates outside the current scope. Check the applied exclusions' relationship impact for additions as well as removals. Excluding a longer name can reveal shorter matches.

## Build a graph from search results

1. In SiYuan's native search, restrict the search to paragraph blocks and search for **Old Pier**.
2. Click **Graph all results** in the search tab or dialog. Click again while reading to cancel.
3. Look for magenta rings around matches. The example adds seven ancestors to five matching paragraphs. Switch to documents only to see documents representing hidden matches.
4. Click **Return to previous configuration** to restore the earlier preset and unsaved changes.

![The temporary search scope includes five matching paragraphs and seven ancestors](images/user-guide/search-en.jpg)

The temporary graph starts with all types and containment enabled. **Refresh graph** reloads data for the original match IDs. Run the search and build the graph again to include new matches. Each new search graph replaces the previous temporary scope.

If pagination is incomplete or the total changes, narrow the scope or select a single block type and search again. Semantic search, encrypted notebook searches and SQL that cannot paginate reliably are unsupported.

## Appearance, positions and export

Open **Graph settings**. By default, node size counts distinct neighbors, so repeated references to one note count as one neighbor. You can also use degree or uniform size. Color nodes by type, notebook or branch. Link width scales separately by relationship type. Containment keeps its base width. Turn off weight scaling to make thin lines easier to follow.

![Display settings for node colors and sizes, label density and links](images/user-guide/appearance-en.jpg)

| What to keep            | How it works                                                                                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Filters and groups      | Update or save a preset. Appearance preferences are stored separately on this device.                                                                                     |
| A temporary arrangement | Drag a node by its circle. Force remembers positions of temporarily filtered nodes for this session.                                                                      |
| A permanent landmark    | In Force, right-click a node or label and select **Pin position**. Saved pins survive preset changes and restarts in this workspace. Clearing selection keeps them.       |
| Visible data            | **Export current graph** downloads JSON with visible nodes and links whose endpoints are both visible. This includes dimmed items. Check excerpts and IDs before sharing. |

## Troubleshooting

| Symptom                            | First check                                                                                                                                                                              |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A note or block is missing         | Click **Inspect** at the bottom of the filter sidebar. Enter the full ID to trace scope, exclusions, type and visibility. Add a target ID to compare original and displayed connections. |
| A node with a self-loop disappears | A self-loop alone counts as isolated. Turn off **Hide isolated nodes**. Eligible selected and manually pinned nodes remain visible.                                                      |
| Recent edits are missing           | Wait for SiYuan to index them and click **Refresh graph**. Open any notice at the lower left to check affected objects, sources and truncation.                                          |
| Pins failed to load or save        | Retry an initial load. After a failed save, edits remain in the window. Confirming **Reload pins** replaces unsaved changes with the workspace copy.                                     |
| Graph computation stops            | The engine attempts one automatic recovery after failure or a stall. If the error persists, follow the retry prompt or narrow the scope.                                                 |

Another Graph reads the local index without editing notes or relationship fields. It follows SiYuan's English or Simplified Chinese setting and keeps note and preset names intact. The runtime must support WebAssembly exception handling. Large-graph performance depends on the data, hardware and layout.

| Feature             | Limits                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Document exclusions | 2,000 rules across both text groups, including up to 128 regexes. 256 characters per rule. 10 seconds for regex matching. |
| Mention exclusions  | 2,000 phrases and 128 regexes. 256 characters per entry. 10 seconds for regex preparation.                                |
| Custom sets         | 50 sets per preset, 2,000 rules and 128 regexes in total. 10 seconds for matching.                                        |
| Search graph        | 500,000 matches, 10,000 pages and two minutes per search.                                                                 |

See [filtering and projection](filtering-pipeline.md) for processing order. See [LICENSE](../LICENSE) and [NOTICE](../NOTICE.md) for terms. The graph retains [Cosmograph](https://cosmograph.app/) attribution.

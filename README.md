# Another Graph

Another Graph maps relationships between SiYuan documents and blocks. Inspect the source paragraphs behind a link, find the shortest path between two nodes, or build a temporary graph from SiYuan search results.

[简体中文](README_zh_CN.md) · [Settings and limits](docs/user-guide.md) · [Mouse and keyboard](docs/mouse-keyboard.md) · [Development](apps/siyuan-plugin/README.md)

![Force layout with community regions, a highlighted neighborhood and links listed by direction](preview.jpg)

## Opening the graph

Install and enable the plugin from the marketplace in **SiYuan Desktop 3.8.3 or later**. The plugin reads the local index and leaves note content and relationship fields unchanged. The interface follows SiYuan’s English or Simplified Chinese language setting.

- **Open the graph** with the toolbar icon or **Alt + Shift + G** (**Option + Shift + G** on macOS).
- **Set the scope** to a document or block by choosing **View in graph** from the context menu of a document tree entry, document title or block.
- **Search within the graph** by title or ID to locate visible nodes without changing the scope.

## Nodes and relationships

In document view, each document represents the references in its blocks. Enable individual block types to see connections between paragraphs.

| Relationship          | How to read it                                                                                                                                        |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Block reference       | The arrow points from the citing block to its target. A single link can represent several references in the same direction, each with its own source. |
| Containment           | Dashed lines show the hierarchy of documents, child documents and blocks.                                                                             |
| Database relationship | Links connect databases, entries and related content. The inspector shows the original endpoints.                                                     |
| Text mention          | When enabled, dotted lines mark possible matches for document titles, names and aliases in the text.                                                  |

Click a node to see incoming and outgoing links in the inspector. Select a linked node in the list to see the records between the pair. Hover to preview a passage or click its source to open it in SiYuan. On the canvas, hover over overlapping links to separate them and click to keep the pair in view.

![References in both directions between two documents and their source paragraphs](screenshots/evidence.jpg)

## Neighborhoods and shortest paths

**Neighborhood** highlights nodes within a chosen number of hops. For references, **Along arrows** follows citations, **Against arrows** traces them back to their sources, and **Both ways** includes both directions. **Shift-click** to add or remove starting nodes.

**Path finder** starts at the node in the inspector and follows the current direction. Enter an exact title or ID for the destination. If titles repeat, choose by location. Each link counts as one hop regardless of the number of references it represents. A shortest path can extend beyond the highlighted neighborhood.

![A two-hop path extending beyond a one-hop neighborhood](screenshots/path.jpg)

## Layouts and grouping

- **Force** supports 2D and 3D. Drag nodes to reposition them. Right-click a node and select **Pin position** to keep its position across presets and restarts in the same workspace.
- **Grouping** detects communities from connections or uses custom sets defined by ID, title or regular expression. The force layout draws members of each group together. In 2D, you can also display group regions.
- **Layered** arranges nodes from left to right by the fewest hops from any starting node. In 2D, crowded layers wrap into columns within a band labeled with the hop count. Unreachable nodes appear separately on the right.

**Shift-click** nodes to trace their direct connections in Layered mode. Positions and hop counts stay fixed while the links between selected nodes brighten. Click **Rearrange layers and fit** in the bottom right to use all selected nodes as layer zero.

![Layered layout showing distance from the starting node in hops](screenshots/layered.jpg)

## Filters and presets

**Filter** limits the graph to a notebook, document or block. Node types and relationship types have separate controls. **Include child documents** determines which documents are in scope. **Containment** controls whether the graph draws parent-child links.

Exclusions can remove a document’s content, omit an entire subtree or hide empty documents. Preview which nodes and links would disappear and which links would lose references before applying the rules. Save the scope, exclusions and grouping together as a preset.

## Graphs from search results

**Graph all results** in SiYuan’s search tab or dialog opens a temporary graph of all matches and their ancestors. Magenta rings mark matching nodes. In document view, the rings mark documents that represent matching blocks. **Return to previous configuration** restores the previous preset and any unsaved filter changes.

![Temporary graph showing search matches, their ancestors and the control to restore the previous configuration](screenshots/search.jpg)

## Appearance and export

Use **Graph settings** to adjust node colors and sizes, label density, link width, opacity and arrowheads. Appearance preferences are stored locally, separately from presets.

**Export current graph** saves visible nodes and links between them as JSON, including dimmed items. Check the file for note excerpts and IDs before sharing.

## Development

[Setup and commands](apps/siyuan-plugin/README.md) ·
[Feature costs](docs/feature-complexity.md) ·
[Filtering and projection](docs/filtering-pipeline.md) ·
[Pressure fixture](scripts/stress-fixture.md) ·
[Rust core](crates/graph-core/README.md)

## License and attribution

Original project code is [MIT licensed](LICENSE). Visualization is provided by
[Cosmograph](https://cosmograph.app/) under
[CC BY-NC 4.0 / separate commercial terms](https://cosmograph.app/docs-general/citing-and-licensing/),
with its attribution preserved. See [NOTICE.md](NOTICE.md) for bundled terms and modifications,
[mention notices](apps/siyuan-plugin/public/third-party-mentions.txt) and
[community notices](apps/siyuan-plugin/public/third-party-communities.txt).

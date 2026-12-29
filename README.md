# Another Graph

Explore your SiYuan notes in 2D or 3D. Start with your whole workspace, a document, a block or a set of search results. Trace a reference back to its source paragraph or find the shortest path between two notes.

[简体中文](README_zh_CN.md) · [Settings and limits](docs/user-guide.md) · [Mouse and keyboard](docs/mouse-keyboard.md) · [Development](apps/siyuan-plugin/README.md)

![Force layout with community regions, a highlighted neighborhood and links listed by direction](preview.jpg)

## Large graphs

In a stress test with 100,000 synthetic blocks in a SiYuan notebook, Another Graph v1.0.3 displayed **100,006 nodes and 499,941 links** in both 2D and 3D force layouts.

From clicking the graph button to loading all nodes and links, the median time over three runs per mode was **8.6 seconds in 2D and 9.2 seconds in 3D**. The layout continued to settle afterward. Times vary with hardware, background activity and the structure of your notes.

## Quick start

1. Install and enable **Another Graph** from the marketplace in **SiYuan Desktop 3.8.3 or later**.
2. Click the toolbar icon or press **Alt + Shift + G** (**Option + Shift + G** on macOS).
3. Search for a visible node by title or ID. Click a result to see what it cites and which notes cite it.

To start with a narrower scope, right-click a document tree entry, document title or block and choose **View in graph**. The plugin reads the local index and leaves note content and relationship fields unchanged. The interface follows SiYuan’s English or Simplified Chinese language setting.

## Links and their sources

In the example below, _Route Plan_ cites _Riverside Trail_ twice. Document view combines both references into one link pointing to _Riverside Trail_. Click the outgoing link in the inspector to see both passages. Hover to preview a passage or click its source to open it in SiYuan.

![Two references from Route Plan to Riverside Trail and one in the opposite direction](screenshots/evidence.jpg)

Enable individual block types to see connections between paragraphs. Hover over overlapping links to separate them and click to keep the pair in view.

| Relationship          | How to read it                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| Block reference       | The arrow points from the citing block to its target.                                                |
| Containment           | Dashed lines show the hierarchy of documents, child documents and blocks.                            |
| Database relationship | Links connect databases, entries and related content. The inspector shows the original endpoints.    |
| Text mention          | When enabled, dotted lines mark possible matches for document titles, names and aliases in the text. |

## Neighborhoods and shortest paths

**Neighborhood** highlights nodes within a chosen number of hops. For references, **Along arrows** follows citations, **Against arrows** traces them back to their sources, and **Both ways** includes both directions. **Shift-click** to add or remove starting nodes.

Enter a destination’s exact title or ID in **Path finder** to find the shortest path from the node in the inspector, following the current direction. Even with just one hop highlighted, the graph finds the two-hop path **Route Plan → Riverside Trail → Old Pier**. Repeated references to the same target count as one hop.

![A two-hop path extending beyond a one-hop neighborhood](screenshots/path.jpg)

## Layouts and grouping

- **Force** supports 2D and 3D. Drag nodes to reposition them. Right-click a node and select **Pin position** to keep its position across presets and restarts in the same workspace.
- **Grouping** detects communities from connections or uses custom sets defined by ID, title or regular expression. The force layout draws members of each group together. In 2D, you can also display group regions.
- **Layered** arranges nodes from left to right by the fewest hops from any starting node. In 2D, crowded layers wrap into columns within a band labeled with the hop count. Unreachable nodes appear separately on the right.

**Shift-click** nodes to trace their direct connections in Layered mode. Positions and hop counts stay fixed while the links between selected nodes brighten. Click **Rearrange layers and fit** in the bottom right to use all selected nodes as layer zero.

![Nodes three hops from Route Plan span multiple columns in the same shaded band](screenshots/layered.jpg)

## Filters and presets

**Filter** limits the graph to a notebook, document or block. Node types and relationship types have separate controls. **Include child documents** determines which documents are in scope. **Containment** controls whether the graph draws parent-child links.

Exclusions can remove a document’s content, omit an entire subtree or hide empty documents. Preview which nodes and links would disappear and which links would lose references before applying the rules. Save the scope, exclusions and grouping together as a preset.

## Graphs from search results

**Graph all results** in SiYuan’s search tab or dialog opens a temporary graph of all matches and their ancestors. Magenta rings mark matching nodes. In document view, the rings mark documents that represent matching blocks. **Return to previous configuration** restores the previous preset and any unsaved filter changes.

![Temporary graph showing search matches, their ancestors and the control to restore the previous configuration](screenshots/search.jpg)

## Appearance and export

Use **Graph settings** to adjust node colors and sizes, label density, link width, opacity and arrowheads. Appearance preferences are stored locally, separately from presets.

**Export current graph** saves visible nodes and links between them as JSON, including dimmed items. Check the file for note excerpts and IDs before sharing.

## Limitations

The runtime must support WebAssembly exception handling. From a single starting node, the graph highlights up to 10,000 nodes in the neighborhood. A notice appears if the result is truncated, and the full graph stays in view. See [Settings and limits](docs/user-guide.md) for search and filter limits.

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

# Another Graph

See which SiYuan notes cite a document, trace a path between two notes, and open the paragraphs behind a link.

[简体中文](README_zh_CN.md) · [User guide](docs/user-guide.md) · [Mouse & keyboard](docs/mouse-keyboard.md) · [Development](apps/siyuan-plugin/README.md)

## Start with one note

Install and enable Another Graph from the marketplace in desktop SiYuan **3.8.3+**. Click the toolbar icon or press **Alt + Shift + G**. You can also choose **View in graph** from the context menu on a document title, a document tree entry or a block.

In this City Walk example from the test workspace, select **Route Plan** in graph search. The inspector lists outgoing and incoming links. Click **Riverside Trail** to see two references, one for the morning walk and one for the return trip.

![Route Plan with three hops highlighted and references listed by direction](preview.jpg)

## Trace a path to another note

Route Plan has no direct reference to Old Pier. Expand **Path finder**, enter **Old Pier** and click **Find path**. The shortest path takes two steps through Riverside Trail. If several destinations share a title, use their locations to choose one.

![Two steps from Route Plan through Riverside Trail to Old Pier](screenshots/path.jpg)

## Compare starting points

**Shift-click** to add starting nodes. Switch to **Layered** to read the graph from left to right by distance from the nearest starting node. Change direction to follow citations or trace them back to their sources.

![Hop layers starting at Route Plan](screenshots/layered.jpg)

## Choose what to explore

- **Focus on a project.** Limit the graph to a notebook, document or block. Preview which nodes and references would disappear if you excluded an archive. Save the filters as a preset.
- **Start with a keyword.** Choose **Graph all results** in SiYuan search to see matches alongside their ancestors. Return to restore your previous filters.
- **Organize the view.** Check text mentions against the original prose. Group nodes by community or custom rules and pin positions in the 2D or 3D force layout.
- **Share a graph.** Export the visible graph as JSON. Check it for excerpts from your notes before sharing.

The interface follows SiYuan's English or Simplified Chinese setting. Another Graph reads the local index and leaves your notes unchanged. The [user guide](docs/user-guide.md) covers the examples, controls and runtime requirements.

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

import { useLocale } from "../../shared/i18n/react";
import { t } from "../../shared/i18n/runtime";
import { presentNode } from "../presentation/present-nodes";
import { useId, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Search, X } from "lucide-react";
import { Popover, PopoverContent } from "@/shared/ui/popover";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/shared/ui/input-group";
import { Button } from "@/shared/ui/button";
import { ScrollArea } from "@/shared/ui/scroll-area";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/shared/ui/empty";
import type { WorkbenchState } from "../model/state";
import { nodeColor } from "../presentation/node-colors";
import { nodeType } from "../../core/scope/graph-model";
import { NODE_TYPE_LABELS, nodeLocation } from "../presentation/graph-labels";
import { SearchOriginBadge } from "./inspector/SearchOriginBadge";

// Bound mounted rows, not the matches available to search.
const SEARCH_PAGE_SIZE = 50;

export function GraphSearch({ state }: { state: WorkbenchState }) {
  useLocale();
  const anchorRef = useRef<HTMLDivElement>(null);
  const { filters, setFilters } = state;
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const resultsId = useId();
  const input = useRef<HTMLInputElement>(null);
  const firstResult = useRef<HTMLButtonElement>(null);
  const focusFirstOnOpen = useRef(false);
  const restoreInputAfterEscape = useRef(false);
  const chosen = useMemo(() => new Set(state.chosenIds), [state.chosenIds]);
  const notebooks = useMemo(
    () => new Map(state.data?.notebooks.map((book) => [book.id, book.name]) ?? []),
    [state.data?.notebooks],
  );
  const lastPage = Math.max(0, Math.ceil(state.results.length / SEARCH_PAGE_SIZE) - 1);
  const currentPage = Math.min(page, lastPage);
  const start = currentPage * SEARCH_PAGE_SIZE;
  const visibleResults = state.results.slice(start, start + SEARCH_PAGE_SIZE);
  return (
    <Popover
      open={open && !!filters.query.trim()}
      onOpenChange={(next, details) => {
        if (details.reason === "escape-key") restoreInputAfterEscape.current = true;
        setOpen(next);
      }}
    >
      <InputGroup ref={anchorRef} className="search-group h-7.5 min-w-32 flex-1">
        <InputGroupInput
          ref={input}
          aria-label={t("text.searchGraphNodes")}
          aria-expanded={open && !!filters.query.trim()}
          aria-controls={resultsId}
          placeholder={t("text.findANodeByTitleOrId")}
          value={filters.query}
          onFocus={() => {
            if (!restoreInputAfterEscape.current) setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && filters.query.trim()) {
              event.preventDefault();
              if (open) firstResult.current?.focus();
              else {
                focusFirstOnOpen.current = true;
                setOpen(true);
              }
            }
          }}
          onChange={(event) => {
            setPage(0);
            setOpen(true);
            setFilters((previous) => ({
              ...previous,
              query: event.target.value,
            }));
          }}
        />
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        {filters.query && (
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="icon-xs"
              aria-label={t("text.clearSearch")}
              onClick={() => {
                setPage(0);
                setFilters((previous) => ({ ...previous, query: "" }));
              }}
            >
              <X />
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
      <PopoverContent
        aria-label={t("text.searchResults")}
        align="start"
        anchor={anchorRef}
        className="search-popover max-h-[min(28rem,var(--available-height))] w-[min(max(20rem,var(--anchor-width)),calc(100vw-1rem))] gap-0 p-0"
        initialFocus={() => {
          const target = focusFirstOnOpen.current ? firstResult.current : false;
          focusFirstOnOpen.current = false;
          return target;
        }}
        finalFocus={() => {
          if (restoreInputAfterEscape.current) input.current?.focus();
          restoreInputAfterEscape.current = false;
          return false;
        }}
      >
        {state.results.length > 0 && (
          <p className="shrink-0 border-b px-3 py-1.5 text-xs text-muted-foreground" role="status">
            {t("search.resultCount", { count: state.results.length })}
          </p>
        )}
        <ScrollArea
          key={`${currentPage}:${filters.query}`}
          id={resultsId}
          aria-label={t("text.nodeSearchResults")}
          className="search-results min-h-0 shrink [&_[data-slot=scroll-area-viewport]]:max-h-[min(24rem,calc(var(--available-height)-4.5rem))]"
          data-scroll-panel
        >
          {state.results.length ? (
            <div className="flex flex-col px-1 py-1">
              {visibleResults.map((node, index) => (
                <Button
                  ref={index === 0 ? firstResult : undefined}
                  key={node.id}
                  variant={chosen.has(node.id) ? "secondary" : "ghost"}
                  className="h-auto w-full justify-start gap-2 py-1.5"
                  onClick={(event) =>
                    state.setSelectedId(node.id, {
                      shiftKey: event.shiftKey,
                      detail: event.detail,
                    })
                  }
                  onDoubleClick={() => state.openDocument(node.id)}
                >
                  <span
                    className="inline-block size-2 shrink-0 rounded-full"
                    style={{
                      background: nodeColor(
                        presentNode(node, state.currentGraph, state.data?.notebooks ?? []),
                        state.colorBy,
                        state.graphSettings?.typeColors,
                      ),
                    }}
                  />
                  <span className="min-w-0 text-left">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate">{node.label}</span>
                      <SearchOriginBadge id={node.id} origins={state.searchOrigins} />
                    </span>{" "}
                    <span className="block truncate text-xs text-muted-foreground">
                      {[
                        NODE_TYPE_LABELS[nodeType(node)] ?? nodeType(node),
                        nodeLocation(node),
                        notebooks.get(node.notebook),
                      ]
                        .filter(Boolean)
                        .join(" · ") || node.id}
                    </span>
                  </span>
                </Button>
              ))}
            </div>
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>{t("text.noMatchingNodes")}</EmptyTitle>
                <EmptyDescription>{t("text.tryAnotherTitleOrId")}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </ScrollArea>
        {lastPage > 0 && (
          <nav
            className="flex shrink-0 items-center justify-between gap-2 border-t p-1"
            aria-label={t("search.pages")}
          >
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("search.previous")}
              disabled={currentPage === 0}
              onClick={() => setPage(currentPage - 1)}
            >
              <ArrowLeft />
            </Button>
            <span className="text-xs tabular-nums text-muted-foreground" role="status">
              {t("search.range", {
                start: start + 1,
                end: start + visibleResults.length,
                total: state.results.length,
              })}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("search.next")}
              disabled={currentPage === lastPage}
              onClick={() => setPage(currentPage + 1)}
            >
              <ArrowRight />
            </Button>
          </nav>
        )}
      </PopoverContent>
    </Popover>
  );
}

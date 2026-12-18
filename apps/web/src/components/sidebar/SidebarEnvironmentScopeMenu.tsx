import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import type { EnvironmentId, EnvironmentMachineKind } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ServerIcon } from "lucide-react";
import { useReducer, useRef } from "react";

import { textDirection } from "~/textDirection";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { reduceSidebarProjectScopeMenuState } from "../Sidebar.logic";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";
import { ScopeRowIcon } from "./SidebarProjectScopeMenu";

const ALL_ENVIRONMENTS_SCOPE_VALUE = "all";

export interface SidebarEnvironmentScopeOption {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly machine: EnvironmentMachineKind;
}

/**
 * Narrows the thread list to threads on the chosen machines, the way the project scope
 * menu narrows it to projects. Click picks one machine; Shift-click toggles more.
 */
export function SidebarEnvironmentScopeMenu({
  environments,
  selectedIds,
  onChange,
}: {
  readonly environments: readonly SidebarEnvironmentScopeOption[];
  readonly selectedIds: readonly string[];
  readonly onChange: (environmentIds: readonly string[]) => void;
}) {
  const gt = useGT();
  const [menuState, dispatchMenu] = useReducer(reduceSidebarProjectScopeMenuState, {
    open: false,
    query: "",
  });
  const baseFilter = ComboboxPrimitive.useFilter();
  const highlightedKeyRef = useRef<string | null>(null);
  const environmentById = new Map<string, SidebarEnvironmentScopeOption>(
    environments.map((environment) => [environment.environmentId, environment] as const),
  );
  const keys: readonly string[] = [
    ALL_ENVIRONMENTS_SCOPE_VALUE,
    ...environments.map((environment) => environment.environmentId),
  ];
  const query = menuState.query.trim().normalize("NFC");
  const filteredKeys =
    query.length === 0
      ? keys
      : keys.filter((key) => {
          const environment = environmentById.get(key);
          return (
            environment !== undefined &&
            baseFilter.contains(environment.label.normalize("NFC"), query)
          );
        });
  const selectedEnvironments = selectedIds.flatMap(
    (environmentId) => environmentById.get(environmentId) ?? [],
  );
  const selectedKey =
    selectedEnvironments.length > 1
      ? null
      : (selectedEnvironments[0]?.environmentId ?? ALL_ENVIRONMENTS_SCOPE_VALUE);
  const labelForKey = (key: string) =>
    environmentById.get(key)?.label ??
    (key === ALL_ENVIRONMENTS_SCOPE_VALUE ? gt`All machines` : key);
  const toggle = (environmentId: string) =>
    onChange(
      selectedIds.includes(environmentId)
        ? selectedIds.filter((candidate) => candidate !== environmentId)
        : [...selectedIds, environmentId],
    );

  return (
    <Combobox
      items={keys}
      filteredItems={filteredKeys}
      autoHighlight
      itemToStringLabel={labelForKey}
      open={menuState.open}
      onOpenChange={(open, eventDetails) => {
        if (eventDetails.isCanceled) return;
        if (!open) highlightedKeyRef.current = null;
        dispatchMenu({ type: "open-changed", open });
      }}
      onItemHighlighted={(key) => {
        highlightedKeyRef.current = key ?? null;
      }}
      value={selectedKey}
      onValueChange={(key, eventDetails) => {
        if (!key) return;
        if (!environmentById.has(key)) {
          onChange([]);
        } else if (eventDetails.event instanceof MouseEvent && eventDetails.event.shiftKey) {
          // Canceling skips Base UI's commit, which would freeze the search query, and its close.
          eventDetails.cancel();
          toggle(key);
        } else {
          onChange([key]);
        }
      }}
    >
      <ComboboxTrigger
        render={
          <SidebarHeaderIconButton
            label={
              selectedEnvironments.length > 0
                ? gt`Machines: ${{
                    machines: selectedEnvironments
                      .map((environment) => environment.label)
                      .join(", "),
                  }}`
                : gt`Machines`
            }
          />
        }
      >
        {selectedEnvironments[0] ? (
          <span className="relative flex shrink-0">
            <EnvironmentMachineIcon
              aria-hidden
              kind={selectedEnvironments[0].machine}
              className="size-4"
            />
            {/* The dot tells a chosen machine apart from the all-machines icon. */}
            <span className="pointer-events-none absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-primary" />
          </span>
        ) : (
          <ServerIcon className="size-4" />
        )}
      </ComboboxTrigger>
      {/* Refocusing the trigger after a pointer close shows its focus ring and opens its tooltip. */}
      <ComboboxPopup
        aria-label={gt`Machines`}
        align="start"
        collisionAvoidance={{ side: "flip", align: "shift" }}
        className="w-[min(16rem,var(--available-width))] overflow-hidden"
        finalFocus={(closeType) => closeType === "keyboard"}
      >
        <ComboboxSearchInput
          aria-label={gt`Search machines`}
          placeholder={gt`Search machines...`}
          value={menuState.query}
          onKeyDown={(event) => {
            if (
              event.defaultPrevented ||
              event.nativeEvent.isComposing ||
              event.keyCode === 229 ||
              event.ctrlKey ||
              event.altKey ||
              event.metaKey ||
              !event.shiftKey ||
              event.key !== "Enter"
            ) {
              return;
            }
            const key = highlightedKeyRef.current;
            if (key === null || !environmentById.has(key) || !filteredKeys.includes(key)) return;
            event.preventDefault();
            toggle(key);
          }}
          onChange={(event) => dispatchMenu({ type: "query-changed", query: event.target.value })}
        />
        <ComboboxEmpty>
          <T>No matching machines.</T>
        </ComboboxEmpty>
        <ComboboxList aria-multiselectable aria-label={gt`Machines`}>
          {(key: string) => {
            const environment = environmentById.get(key) ?? null;
            const isSelected = environment
              ? selectedIds.includes(environment.environmentId)
              : selectedEnvironments.length === 0;
            const label = labelForKey(key);
            return (
              <ComboboxItem
                key={key}
                hideIndicator
                value={key}
                aria-selected={isSelected}
                // The icon badge marks selection; Base UI's single value would shade one row.
                data-selected={undefined}
              >
                <ScopeRowIcon isSelected={isSelected}>
                  {environment ? (
                    <EnvironmentMachineIcon
                      aria-hidden
                      kind={environment.machine}
                      className="size-4 shrink-0"
                    />
                  ) : (
                    <ServerIcon className="size-4 shrink-0" />
                  )}
                </ScopeRowIcon>
                <span
                  className="min-w-0 truncate text-sm"
                  dir={environment ? textDirection(label) : undefined}
                >
                  {label}
                </span>
              </ComboboxItem>
            );
          }}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}

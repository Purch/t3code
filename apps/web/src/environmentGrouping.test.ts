import { EnvironmentId, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  buildPhysicalToLogicalProjectKeyMap,
  buildSidebarProjectPickerEntries,
  buildSidebarProjectSnapshots,
  narrowProjectGroupToEnvironments,
  resolveSidebarProjectScope,
} from "./sidebarProjectGrouping";
import type { Project } from "./types";

const primaryEnvironmentId = EnvironmentId.make("env-primary");
const remoteEnvironmentId = EnvironmentId.make("env-remote");
const repositoryIdentity = {
  canonicalKey: "github.com/example/shared-repo",
  locator: {
    source: "git-remote" as const,
    remoteName: "origin",
    remoteUrl: "https://github.com/example/shared-repo.git",
  },
};
const defaultGroupingSettings = {
  sidebarProjectGroupingMode: "repository" as const,
  sidebarProjectGroupingOverrides: {},
};

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: ProjectId.make("project-1"),
    environmentId: primaryEnvironmentId,
    title: "shared-repo",
    workspaceRoot: "/tmp/shared-repo",
    repositoryIdentity: null,
    defaultModelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5-codex",
    },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
    ...overrides,
  };
}

describe("environment grouping", () => {
  it("narrows the sidebar project scope to the chosen environments", () => {
    const sharedPrimary = makeProject({ repositoryIdentity });
    const sharedRemote = makeProject({
      id: ProjectId.make("shared-remote"),
      environmentId: remoteEnvironmentId,
      repositoryIdentity,
    });
    const primaryOnly = makeProject({
      id: ProjectId.make("primary-only"),
      title: "primary-only",
      workspaceRoot: "/tmp/primary-only",
    });
    const remoteOnly = makeProject({
      id: ProjectId.make("remote-only"),
      environmentId: remoteEnvironmentId,
      title: "remote-only",
      workspaceRoot: "/tmp/remote-only",
    });
    const groups = buildSidebarProjectSnapshots({
      projects: [sharedPrimary, sharedRemote, primaryOnly, remoteOnly],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    });
    const primaryOnlyKey = groups.find((group) => group.displayName === "primary-only")!.projectKey;
    const scope = (keys: string[], environmentIds: string[]) =>
      resolveSidebarProjectScope({ groups, keys, environmentIds });
    const remoteKeys = [
      `${remoteEnvironmentId}:${sharedRemote.id}`,
      `${remoteEnvironmentId}:${remoteOnly.id}`,
    ];

    // An environment alone scopes every project on it.
    expect([...(scope([], [remoteEnvironmentId]).scopedProjectKeys ?? [])].toSorted()).toEqual(
      remoteKeys.toSorted(),
    );
    // A project that spans environments keeps only its members on the chosen ones, so a
    // new thread there lands on a chosen environment.
    const shared = scope([repositoryIdentity.canonicalKey], [remoteEnvironmentId]);
    expect([...(shared.scopedProjectKeys ?? [])]).toEqual([remoteKeys[0]]);
    expect(shared.newThreadGroups).toMatchObject([
      {
        environmentId: remoteEnvironmentId,
        id: sharedRemote.id,
        memberProjectRefs: [{ environmentId: remoteEnvironmentId, projectId: sharedRemote.id }],
      },
    ]);
    // A chosen project with nothing on the chosen environments drops out of the scope.
    const outside = scope([primaryOnlyKey], [remoteEnvironmentId]);
    expect(outside.projectScopeKeys).toEqual([]);
    expect([...(outside.scopedProjectKeys ?? [])].toSorted()).toEqual(remoteKeys.toSorted());
    // A checkout archived on the chosen environment offers nothing to start a thread in.
    const archivedRemote = buildSidebarProjectSnapshots({
      projects: [sharedPrimary, { ...sharedRemote, archivedAt: "2026-01-02T00:00:00.000Z" }],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    });
    expect(
      resolveSidebarProjectScope({
        groups: archivedRemote,
        keys: [repositoryIdentity.canonicalKey],
        environmentIds: [remoteEnvironmentId],
      }).newThreadGroups,
    ).toEqual([]);
    // Narrowing keeps the group's own checkout while it is still chosen.
    const thirdEnvironmentId = EnvironmentId.make("env-third");
    const threeMachines = buildSidebarProjectSnapshots({
      projects: [
        { ...sharedRemote },
        sharedPrimary,
        makeProject({
          id: ProjectId.make("shared-third"),
          environmentId: thirdEnvironmentId,
          repositoryIdentity,
        }),
      ],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    });
    expect(
      narrowProjectGroupToEnvironments(threeMachines[0]!, [
        remoteEnvironmentId,
        primaryEnvironmentId,
      ]),
    ).toMatchObject({ environmentId: primaryEnvironmentId, id: sharedPrimary.id });
    // With every project on one environment there is nothing to narrow.
    expect(
      resolveSidebarProjectScope({
        groups: groups.filter((group) => group.displayName === "primary-only"),
        keys: [],
        environmentIds: [primaryEnvironmentId],
      }),
    ).toMatchObject({ environmentIds: [], scopedProjectKeys: null });
    // An environment that holds no projects, such as a removed one, reads as all environments.
    expect(scope([], ["env-gone"])).toMatchObject({ environmentIds: [], scopedProjectKeys: null });
  });

  it("reuses a grouping index only for the same project snapshot and grouping inputs", () => {
    const projects = [
      makeProject({ repositoryIdentity }),
      makeProject({ repositoryIdentity, environmentId: remoteEnvironmentId }),
    ];
    const input = { projects, settings: defaultGroupingSettings, primaryEnvironmentId };
    const initial = buildPhysicalToLogicalProjectKeyMap(input);
    expect(new Set(initial.values()).size).toBe(1);
    expect(buildPhysicalToLogicalProjectKeyMap({ ...input, settings: { ...input.settings } })).toBe(
      initial,
    );
    const split = buildPhysicalToLogicalProjectKeyMap({
      ...input,
      settings: { ...input.settings, sidebarProjectGroupingMode: "separate" },
    });
    expect(new Set(split.values()).size).toBe(2);
    expect(
      buildPhysicalToLogicalProjectKeyMap({ ...input, projects: projects.slice(0, 1) }).size,
    ).toBe(1);
    const current = buildPhysicalToLogicalProjectKeyMap(input);
    const differentOptions = {
      ...input,
      settings: { ...input.settings, sidebarProjectGroupingOverrides: {} },
    };
    const changed = buildPhysicalToLogicalProjectKeyMap(differentOptions);
    expect(changed).not.toBe(current);
    expect(
      buildPhysicalToLogicalProjectKeyMap({ ...differentOptions, primaryEnvironmentId: null }),
    ).not.toBe(changed);
  });

  it("dedupes stale project rows before logical grouping", () => {
    const staleWithoutRepositoryIdentity = makeProject({
      id: ProjectId.make("project-stale"),
      repositoryIdentity: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const canonical = makeProject({
      id: ProjectId.make("project-canonical"),
      repositoryIdentity,
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    const remote = makeProject({
      id: ProjectId.make("project-remote"),
      environmentId: remoteEnvironmentId,
      repositoryIdentity,
    });

    const snapshots = buildSidebarProjectSnapshots({
      projects: [staleWithoutRepositoryIdentity, canonical, remote],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: (environmentId) =>
        environmentId === remoteEnvironmentId ? "remote" : "primary",
    });

    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.projectKey).toBe(repositoryIdentity.canonicalKey);
    expect(snapshots[0]?.memberProjects.map((project) => project.id)).toEqual([
      canonical.id,
      remote.id,
    ]);
    expect(snapshots[0]?.memberProjectRefs).toEqual([
      {
        environmentId: primaryEnvironmentId,
        projectId: staleWithoutRepositoryIdentity.id,
      },
      { environmentId: primaryEnvironmentId, projectId: canonical.id },
      { environmentId: remoteEnvironmentId, projectId: remote.id },
    ]);

    const [pickerEntry] = buildSidebarProjectPickerEntries({
      groups: snapshots,
      preferredProjectRef: {
        environmentId: primaryEnvironmentId,
        projectId: staleWithoutRepositoryIdentity.id,
      },
    });
    expect(pickerEntry?.isPreferred).toBe(true);
    expect(pickerEntry?.targetProject.id).toBe(canonical.id);
  });

  it("keeps the current environment when available and falls back otherwise", () => {
    const currentPrimary = makeProject({ repositoryIdentity });
    const currentRemote = makeProject({
      id: ProjectId.make("current-remote"),
      environmentId: remoteEnvironmentId,
      repositoryIdentity,
    });
    const destinationRepositoryIdentity = {
      canonicalKey: "github.com/example/destination",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/example/destination.git",
      },
    };
    const destinationPrimary = makeProject({
      id: ProjectId.make("destination-primary"),
      title: "destination",
      workspaceRoot: "/tmp/destination",
      repositoryIdentity: destinationRepositoryIdentity,
    });
    const destinationRemoteIdentity = {
      ...destinationRepositoryIdentity,
      rootPath: "/remote/destination",
    };
    const destinationRemoteSubfolder = makeProject({
      id: ProjectId.make("destination-remote-subfolder"),
      environmentId: remoteEnvironmentId,
      title: "destination-app",
      workspaceRoot: "/remote/destination/app",
      repositoryIdentity: destinationRemoteIdentity,
    });
    const destinationRemote = makeProject({
      id: ProjectId.make("destination-remote"),
      environmentId: remoteEnvironmentId,
      title: "destination",
      workspaceRoot: "/remote/destination",
      repositoryIdentity: destinationRemoteIdentity,
    });
    const fallbackPrimary = makeProject({
      id: ProjectId.make("fallback-primary"),
      title: "fallback",
      workspaceRoot: "/tmp/fallback",
    });
    const groups = buildSidebarProjectSnapshots({
      projects: [
        currentPrimary,
        currentRemote,
        destinationPrimary,
        destinationRemoteSubfolder,
        destinationRemote,
        fallbackPrimary,
      ],
      settings: defaultGroupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    });

    const entries = buildSidebarProjectPickerEntries({
      groups,
      preferredProjectRef: {
        environmentId: remoteEnvironmentId,
        projectId: currentRemote.id,
      },
    });
    const destination = entries.find(
      (entry) => entry.group.projectKey === destinationRepositoryIdentity.canonicalKey,
    );
    const fallback = entries.find((entry) => entry.group.displayName === "fallback");

    expect(destination?.targetProject).toMatchObject({
      environmentId: remoteEnvironmentId,
      id: destinationRemote.id,
    });
    expect(fallback?.targetProject).toMatchObject({
      environmentId: primaryEnvironmentId,
      id: fallbackPrimary.id,
    });
  });
});

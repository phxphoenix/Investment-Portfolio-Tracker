import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InstrumentTaxonomyView } from "@/features/taxonomy/components/InstrumentTaxonomyView";
import type {
  EffectiveInstrumentDto,
  TagDto,
} from "@/features/taxonomy/contracts";

const SAMPLE_TAGS: TagDto[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "retirement",
    colorToken: "viz-1",
    instrumentCount: 1,
    createdAt: "2026-06-01T00:00:00.000Z",
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "core",
    colorToken: "viz-2",
    instrumentCount: 0,
    createdAt: "2026-06-01T00:00:00.000Z",
  },
];

const SAMPLE_INSTRUMENTS: EffectiveInstrumentDto[] = [
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    isin: "IE00BK5BQT80",
    ticker: "VWCE.DE",
    mic: "XETR",
    currency: "EUR",
    listingCountry: "DE",
    isActive: true,
    verified: true,
    displayName: "Vanguard All-World Core",
    assetClass: "ETF",
    exposureRegion: "Developed Markets",
    hasOverride: true,
    globalDefaults: {
      name: "Vanguard FTSE All-World UCITS ETF",
      assetClass: "ETF",
      exposureRegion: "Global",
      listingCountry: "DE",
      mic: "XETR",
      currency: "EUR",
    },
    override: {
      aliasName: "Vanguard All-World Core",
      overrideAssetClass: null,
      overrideExposureRegion: "Developed Markets",
      notes: "Core IKE position",
      updatedAt: "2026-06-15T10:00:00.000Z",
    },
    tags: [
      {
        id: SAMPLE_TAGS[0]!.id,
        name: "retirement",
        colorToken: "viz-1",
      },
    ],
  },
  {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    isin: "US5949181045",
    ticker: "MSFT",
    mic: "XNAS",
    currency: "USD",
    listingCountry: "US",
    isActive: true,
    verified: true,
    displayName: "Microsoft Corporation",
    assetClass: "STOCK",
    exposureRegion: "US",
    hasOverride: false,
    globalDefaults: {
      name: "Microsoft Corporation",
      assetClass: "STOCK",
      exposureRegion: "US",
      listingCountry: "US",
      mic: "XNAS",
      currency: "USD",
    },
    override: null,
    tags: [],
  },
];

describe("InstrumentTaxonomyView & InstrumentDrawer", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders populated instruments with Overridden badge, global defaults, and custom tag chips", () => {
    render(
      <InstrumentTaxonomyView
        initialInstruments={SAMPLE_INSTRUMENTS}
        initialTags={SAMPLE_TAGS}
      />
    );

    expect(
      screen.getByRole("heading", { name: "Instruments & Custom Tags" })
    ).toBeInTheDocument();
    expect(screen.getByText("VWCE.DE")).toBeInTheDocument();
    expect(screen.getByText("IE00BK5BQT80")).toBeInTheDocument();
    expect(screen.getByText("Overridden")).toBeInTheDocument();
    expect(screen.getByText("— (Using Global)")).toBeInTheDocument();
    expect(screen.getAllByText("#retirement").length).toBeGreaterThanOrEqual(1);
  });

  it("opens InstrumentDrawer, saves override + tags, and supports Reset to Global Default", async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.includes("/override") && init?.method === "PUT") {
        return new Response(
          JSON.stringify({ ok: true, data: SAMPLE_INSTRUMENTS[0] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (target.includes("/tags") && init?.method === "PUT") {
        return new Response(
          JSON.stringify({ ok: true, data: SAMPLE_INSTRUMENTS[0] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (target.includes("/override") && init?.method === "DELETE") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: { ...SAMPLE_INSTRUMENTS[0], hasOverride: false, override: null },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (target.startsWith("/api/tags")) {
        return new Response(
          JSON.stringify({ ok: true, data: { items: SAMPLE_TAGS, total: 2 } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: { items: SAMPLE_INSTRUMENTS, total: 2 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <InstrumentTaxonomyView
        initialInstruments={SAMPLE_INSTRUMENTS}
        initialTags={SAMPLE_TAGS}
      />
    );

    // Open drawer for VWCE.DE
    fireEvent.click(
      screen.getByRole("button", { name: "Edit VWCE.DE Override" })
    );

    expect(
      screen.getByRole("dialog", { name: "Override: VWCE.DE" })
    ).toBeInTheDocument();

    const aliasInput = screen.getByLabelText("Custom Display Alias");
    fireEvent.change(aliasInput, { target: { value: "My Core ETF" } });

    fireEvent.click(screen.getByRole("button", { name: "Save Override" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/instruments/${SAMPLE_INSTRUMENTS[0]!.id}/override`,
        expect.objectContaining({ method: "PUT" })
      );
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/instruments/${SAMPLE_INSTRUMENTS[0]!.id}/tags`,
        expect.objectContaining({ method: "PUT" })
      );
    });

    // Re-open and click Reset to Global Default
    fireEvent.click(
      screen.getByRole("button", { name: "Edit VWCE.DE Override" })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Reset to Global Default" })
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/instruments/${SAMPLE_INSTRUMENTS[0]!.id}/override`,
        expect.objectContaining({ method: "DELETE" })
      );
    });
  });

  it("creates a new custom tag via TagManagerCard", async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const target = String(url);
      if (target === "/api/tags" && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              id: "33333333-3333-4333-8333-333333333333",
              name: "dividend",
              colorToken: "viz-3",
              instrumentCount: 0,
              createdAt: "2026-06-15T10:00:00.000Z",
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
      if (target.startsWith("/api/tags")) {
        return new Response(
          JSON.stringify({ ok: true, data: { items: SAMPLE_TAGS, total: 2 } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: { items: SAMPLE_INSTRUMENTS, total: 2 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <InstrumentTaxonomyView
        initialInstruments={SAMPLE_INSTRUMENTS}
        initialTags={SAMPLE_TAGS}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "+ New Tag" }));
    fireEvent.change(screen.getByLabelText("Tag Name"), {
      target: { value: "#dividend" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Color viz-3" }));
    fireEvent.click(screen.getByRole("button", { name: "Create Tag" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/tags",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ name: "dividend", colorToken: "viz-3" }),
        })
      );
    });
  });

  it("renders actionable empty state and accessible error state", () => {
    const { unmount } = render(
      <InstrumentTaxonomyView initialInstruments={[]} initialTags={[]} />
    );

    expect(screen.getByText("No Matching Instruments")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Show All Instruments" })
    ).toBeInTheDocument();

    unmount();

    render(
      <InstrumentTaxonomyView
        initialInstruments={[]}
        initialTags={[]}
        initialError="404 Not Found — Cross-Tenant Tag Rejected"
      />
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "404 Not Found — Cross-Tenant Tag Rejected"
    );
    expect(
      screen.getByRole("button", { name: "Reload Dictionary" })
    ).toBeInTheDocument();
  });
});

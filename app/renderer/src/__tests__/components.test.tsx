import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PosterVisual } from "../components/PosterVisual";
import { SamplePosterCard } from "../components/SamplePosterCard";
import type { MovieRecord } from "../../../shared/contracts";

// ---------------------------------------------------------------------------
// SamplePosterCard
// ---------------------------------------------------------------------------
describe("SamplePosterCard", () => {
  const sample = { title: "Iron Man", year: "2008", accent: "linear-gradient(180deg, #f00, #000)" };

  it("renders the title", () => {
    render(<SamplePosterCard sample={sample} />);
    expect(screen.getByText("Iron Man")).toBeInTheDocument();
  });

  it("renders the year", () => {
    render(<SamplePosterCard sample={sample} />);
    expect(screen.getByText("2008")).toBeInTheDocument();
  });

  it("applies the accent as inline background style", () => {
    const { container } = render(<SamplePosterCard sample={sample} />);
    const card = container.firstChild as HTMLElement;
    expect(card.style.background).toBe(sample.accent);
  });

  it("applies base class without small prop", () => {
    const { container } = render(<SamplePosterCard sample={sample} />);
    expect((container.firstChild as HTMLElement).className).toBe("sample-poster");
  });

  it("applies small class when small prop is true", () => {
    const { container } = render(<SamplePosterCard sample={sample} small />);
    expect((container.firstChild as HTMLElement).className).toBe("sample-poster small");
  });

  it("renders the 'Featured' label", () => {
    render(<SamplePosterCard sample={sample} />);
    expect(screen.getByText("Featured")).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// PosterVisual
// ---------------------------------------------------------------------------
describe("PosterVisual", () => {
  it("renders <img> when posterUrl is present", () => {
    const movie = makeMovie({ posterUrl: "https://example.com/poster.jpg" });
    render(<PosterVisual movie={movie} />);
    const img = screen.getByRole("img");
    expect(img).toHaveAttribute("src", "https://example.com/poster.jpg");
    expect(img).toHaveAttribute("alt", movie.title);
  });

  it("renders fallback div when posterUrl is null", () => {
    const movie = makeMovie({ posterUrl: null });
    const { container } = render(<PosterVisual movie={movie} />);
    expect(container.querySelector(".poster-fallback")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  it("shows movie title in fallback", () => {
    const movie = makeMovie({ posterUrl: null, title: "Unique Movie Title" });
    render(<PosterVisual movie={movie} />);
    expect(screen.getByText("Unique Movie Title")).toBeInTheDocument();
  });

  it("shows year and resolution in fallback", () => {
    const movie = makeMovie({ posterUrl: null, year: 2022, resolution: "4K" });
    render(<PosterVisual movie={movie} />);
    expect(screen.getByText(/2022/)).toBeInTheDocument();
    expect(screen.getByText(/4K/)).toBeInTheDocument();
  });

  it("shows Unknown year when year is null", () => {
    const movie = makeMovie({ posterUrl: null, year: null });
    render(<PosterVisual movie={movie} />);
    expect(screen.getByText(/Unknown year/)).toBeInTheDocument();
  });

  it("applies base class by default", () => {
    const { container } = render(<PosterVisual movie={makeMovie()} />);
    expect((container.firstChild as HTMLElement).className).toBe("poster-visual");
  });

  it("applies compact class", () => {
    const { container } = render(<PosterVisual movie={makeMovie()} compact />);
    expect((container.firstChild as HTMLElement).className).toBe("poster-visual compact");
  });

  it("applies detail class (overrides compact)", () => {
    const { container } = render(<PosterVisual movie={makeMovie()} detail compact />);
    expect((container.firstChild as HTMLElement).className).toBe("poster-visual detail");
  });

  it("renders the poster-shade overlay", () => {
    const { container } = render(<PosterVisual movie={makeMovie()} />);
    expect(container.querySelector(".poster-shade")).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------
function makeMovie(overrides: Partial<MovieRecord> = {}): MovieRecord {
  return {
    id: "test-id",
    title: "Test Movie",
    videoId: "TEST-001",
    year: 2023,
    resolution: "1080p",
    posterUrl: "https://example.com/poster.jpg",
    posterSource: "web",
    sourcePath: "C:/library/normal/test.mp4",
    folderPath: "C:/library/normal",
    libraryMode: "normal",
    actresses: [],
    keywords: [],
    subtitles: [],
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

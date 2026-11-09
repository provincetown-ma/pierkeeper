import { useLayoutEffect } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import * as draftTransport from "./uploadPhotoDraft";
import { usePhotoDraftUploads } from "./usePhotoDraftUploads";

afterEach(() => vi.restoreAllMocks());

// A photo can be dropped after the component committed and before React ran its passive
// effects (the effects of a render that no discrete event caused run in a later task). A layout
// effect runs in that window. The photo must stay in the list: the setup of the hook must not
// reset a list that already holds an item. The VesselConversation tests failed at random on
// this order, because a drop right after the composer appeared lost its photos.
function Probe({ file }: { file: File }) {
  const uploads = usePhotoDraftUploads("personal", "v1", true);
  useLayoutEffect(() => { uploads.add([file]); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <ul aria-label="Photos">{uploads.items.map((item) => <li key={item.id}>{item.file.name}</li>)}</ul>;
}

describe("usePhotoDraftUploads", () => {
  it("keeps a photo added before the passive effects of the first render run", async () => {
    vi.spyOn(draftTransport, "uploadPhotoDraft").mockImplementation(() => new Promise(() => {}));
    render(<Probe file={new File(["a"], "early.jpg", { type: "image/jpeg" })} />);
    await waitFor(() => expect(screen.getByText("early.jpg")).toBeInTheDocument());
    // The list must still hold the photo after every effect has run.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText("early.jpg")).toBeInTheDocument();
  });
});

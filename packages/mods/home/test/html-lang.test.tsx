// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HarnessApp } from "../../../ui/src";
import { FakeClient } from "../../../ui/test/fake-client";
import { render } from "./home-block";

afterEach(() => cleanup());

describe("<html lang>", () => {
  it("is set in the commit that shows the translated text, not one turn later", async () => {
    // Answered offer: the Home card is another test's.
    const client = new FakeClient({ language: "en", folder: "/Users/me/Documents/Demo", engineId: "claude", languageOffered: true });
    client.state.config.language = "es";
    client.languageStrings.es = { "core:home.start": "Empezar {{name}}" };
    document.documentElement.lang = "en";
    // A MutationObserver runs right after the task that changed the DOM: what it reads is what that commit left.
    let first: string | undefined;
    const observer = new MutationObserver(() => {
      if (first === undefined && document.body.textContent?.includes("Empezar Demo")) first = document.documentElement.lang;
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    try {
      render(<HarnessApp client={client} />);
      await screen.findByRole("button", { name: "Empezar Demo" });
    } finally {
      observer.disconnect();
    }
    expect(first).toBe("es");
  });
});

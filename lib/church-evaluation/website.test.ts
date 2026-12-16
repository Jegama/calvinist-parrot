import { expect, it } from "vitest";
import { normalizeChurchWebsite } from "./website";

it.each([
  [" example.church ", "https://example.church/", "example.church"],
  ["http://www.EXAMPLE.church./visit?from=city#about", "http://www.example.church./visit?from=city#about", "example.church"],
  ["east.example.church:8443/engage", "https://east.example.church:8443/engage", "east.example.church"],
  ["example.church/?a=https://next.example", "https://example.church/?a=https://next.example", "example.church"],
  ["église.example", "https://xn--glise-9ra.example/", "xn--glise-9ra.example"],
])("matches a domain without stripping the submitted address %s", (input, url, domain) => {
  expect(normalizeChurchWebsite(input)).toEqual({ url, domain });
});

it.each(["", "https://", "   ", "/about", "not a website", "mailto:contact@example.church", "ftp://example.church", "https://user@example.church"])(
  "rejects an invalid church website %s", input => {
    expect(normalizeChurchWebsite(input)).toBeNull();
  },
);

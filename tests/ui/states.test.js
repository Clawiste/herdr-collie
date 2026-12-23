import { expect, test } from "bun:test";
import { paletteOf } from "../../mods/collie/ui/palette.js";
import { connecting } from "../../mods/collie/ui/states.js";
import { drawn } from "../support/kit.js";
import { THEME } from "../support/samples.js";

test("before collie answers, the panel says it is connecting", () => {
  expect(drawn(connecting(paletteOf(THEME)))).toMatchSnapshot();
});

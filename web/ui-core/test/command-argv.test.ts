import { expect, it } from "vitest";
import { displayCommand, parseCommand } from "../src/command-argv";

it("round-trips exact literal argv without expansions or escaping", () => {
  const argv = ["C:\\Program Files\\agent.exe", "--", "", "some words", 'say "hello"', "that's fine", "$HOME", "*", "\\"];
  expect(parseCommand(displayCommand(argv)!)).toEqual(argv);
  expect(displayCommand(["handler", "--", "agent"])).toBe("handler -- agent");
  expect(displayCommand(["handler", `both ' and "`])).toBeUndefined();
  expect(parseCommand('handler "unfinished')).toBeUndefined();
  expect(parseCommand('"" handler')).toBeUndefined();
});

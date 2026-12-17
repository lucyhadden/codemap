// Glob -> RegExp. Supports **, *, ?, {a,b}. Anchored, matched against posix repo-relative paths.
export function globToRegex(glob) {
  let re = "";
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          re += "(?:.*/)?";
        } else re += ".*";
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else if (c === "{") {
      braces++;
      re += "(?:";
    } else if (c === "}" && braces > 0) {
      braces--;
      re += ")";
    } else if (c === "," && braces > 0) re += "|";
    else if ("\\^$.|+()[]{}".includes(c)) re += "\\" + c;
    else re += c;
  }
  if (braces !== 0) throw new Error(`unbalanced { } in glob "${glob}"`);
  return new RegExp("^" + re + "$");
}

export const globMatcher = (globs) => {
  const res = (globs || []).map(globToRegex);
  return (p) => res.some((r) => r.test(p));
};

# Changelog

## 1.0.2

- Fixed: **Apply Fix** and **Preview Diff** in the rating card did nothing on Windows, or when the
  path had spaces or special characters, and said that the code had changed.

## 1.0.1

- Screenshots on the extension's page, and a link to the source code.

## 1.0.0

The first release.

- **Line ratings** for C++, Java and Python: Bug, Warning, Slow, OK, Clean and Optimal, with a
  badge beside each rated line. The checks run on your computer as you type.
- **Rating card** when you point at a rated line: why the rating matters, the suggested fix, and
  links to apply or preview it.
- **Suggested fixes** in the Quick Fix menu, above the line and in the sidebar, with a
  side-by-side preview. When more than one fix is possible, you get advice instead.
- **Constraint check**: write the problem's limits in a comment, such as `// n <= 200000, 1s`,
  and loops that need too many steps are marked Slow.
- **Sidebar** with the Eval Bar, a score and a list of the lines to fix.
- **Optional AI review** with GitHub Copilot, Ollama or your own Claude API key. It is off by
  default and runs only when you ask for it.

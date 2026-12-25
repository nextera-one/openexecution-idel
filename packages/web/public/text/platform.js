// What differs by the operating system the server runs on. Nothing here touches the page.
// The platform is a name of Node.js, such as win32, or "" while it is unknown.

const LABELS = { win32: "Windows / PowerShell", darwin: "macOS / POSIX shell", linux: "Linux / POSIX shell", "": "detected OS" };

export function platformLabel(platform) {
  return LABELS[platform] ?? `${platform} / POSIX shell`;
}

const EXAMPLES = {
  win32: {
    shell: "winget install --id Git.Git -e",
    packages: "search.winget.package query=Git\nshow.winget.package id=Git.Git\ninstall.winget.package id=Git.Git",
    packageTitle: "Elevation And Windows Packages",
    packageNote:
      "Some installers open UAC or interactive prompts. Use curated IDEL package commands when possible; use a sh tab when an installer needs native interaction.",
    wait: "run.script path=./scripts/start.ps1 shell=powershell && wait.time seconds=2 && tail.file file=app.log lines=40",
  },
  darwin: {
    shell: "brew install git",
    packages: "search.brew.package query=git\nshow.brew.package name=git\ninstall.brew.package name=git",
    packageTitle: "Elevation And macOS Packages",
    packageNote:
      "Homebrew usually does not need sudo. If a command asks for elevation or opens an interactive prompt, run it from a sh tab.",
    wait: "run.script path=./scripts/start.sh shell=bash && wait.time seconds=2 && tail.file file=app.log lines=40",
  },
  linux: {
    shell: "sudo apt install git",
    packages: "search.apt.package query=git\nshow.apt.package name=git\ninstall.apt.package name=git",
    packageTitle: "Sudo And Apt",
    packageNote:
      "Use curated IDEL apt commands for structured installs and audit decisions. Use a sh tab for interactive sudo password prompts or package prompts.",
    wait: "run.script path=./scripts/start.sh shell=bash && wait.time seconds=2 && tail.file file=app.log lines=40",
  },
};

/** The examples of the knowledge base: { shell, packages, packageTitle, packageNote, wait }. */
export function platformExamples(platform) {
  return EXAMPLES[platform] ?? EXAMPLES.linux;
}

/** Whether Ctrl+C copies on the computer of the user. On a Mac that is Cmd+C, and Ctrl+C only interrupts. */
export function ctrlCopies(platform = navigator.platform) {
  return !platform.startsWith("Mac");
}

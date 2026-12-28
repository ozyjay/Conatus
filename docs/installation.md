# Install Conatus

**Moving from ThinkDial or CodexEC?** VS Code treats Conatus as a separate extension. Your local conversations and preferences stay with the original extension. Sign in again in Conatus and set `conatus.codexPath` if you use a custom CLI path.

1. Install **Conatus** (`crunchycodes.conatus`) in desktop VS Code. For a downloaded VSIX, [choose a build](#preview-and-diagnostic-builds) and run **Extensions: Install from VSIX…**.
2. Select the **Conatus** icon (a three-part wing) in the Activity Bar. For **Work**, open one trusted local folder and choose **Sign in to Codex** if prompted. Conatus reuses an existing Codex sign-in. For **Guide**, choose **Continue with ChatGPT** and review the [privacy notice](../PRIVACY.md).

For other Guide and Work providers, see [provider setup](providers.md). Return to the [README](../README.md#get-started) for your first draft check.

## Preview and diagnostic builds

Use the **preview** for everyday testing. Choose a **diagnostic build** when investigating a specific issue.

| Build | VSIX filename | When to use it |
| --- | --- | --- |
| Portable preview | `conatus-<version>.vsix` | Install on desktop VS Code for Windows, Linux or macOS. |
| Apple silicon preview | `conatus-darwin-arm64-<version>.vsix` | Use the bundled Apple Foundation Models helper on compatible Macs. |
| Apple silicon diagnostics | `conatus-diagnostics.vsix` | Reproduce an issue with extra logging for Guide access and research tools. |

Stable and pre-release packages use the same extension ID. VS Code shows the channel for each Marketplace version. Installing one can replace another with the same version. Keep the preview VSIX so you can switch back.

After switching builds, run **Developer: Reload Window** from the Command Palette and reopen Conatus. To verify that Guide diagnostics are active, open **View → Output**, select **Conatus** and change **Guide**. Look for a new **Chat access selected** entry before reproducing the issue. To return to the preview, reinstall its VSIX and reload the window again.

## Preview compatibility

The portable preview targets desktop VS Code 1.90 or later on Windows, Linux and macOS. We tested the sidebar and model discovery on Apple silicon in VS Code 1.90.0 and 1.150.0 with Codex CLI 0.137.0. The Windows, Linux and Intel Mac desktop flows still need live validation. Work mode requires one local folder. Remote windows, multi-root workspaces and Restricted Mode cannot start the agent. Guide is available independently of workspace trust.

Conatus handles command and file approvals, turn-scoped permissions, tool questions and MCP forms or HTTPS requests tied to the active turn. Press Escape to cancel a prompt. Review the entire request before approving. Model availability depends on your CLI, provider and account.

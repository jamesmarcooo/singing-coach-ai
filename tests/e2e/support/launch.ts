/** Args every Chromium launch needs: lets an AudioContext run without a click. */
const BASE_ARGS = ["--autoplay-policy=no-user-gesture-required"];

/**
 * Launch options for Playwright. Use in `test.use({ launchOptions: chromiumLaunchOptions([...]) })`
 * so that extra args (e.g. a fake mic) keep the base args and `PW_CHROMIUM_PATH`.
 */
export function chromiumLaunchOptions(extraArgs: string[] = []) {
  const executablePath = process.env.PW_CHROMIUM_PATH;
  return {
    args: [...BASE_ARGS, ...extraArgs],
    ...(executablePath ? { executablePath } : {}),
  };
}

import { hashPassword } from "../server/auth/password.ts";

// Prints an OWNER_PASSWORD_HASH for a password typed without echo. The password itself is never printed or stored.
// Usage: npm run hash-password

async function readHidden(prompt: string) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/u, "");
  }
  stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise<string>((resolve, reject) => {
    let value = "";
    const onData = (key: string) => {
      for (const char of key) {
        if (char === "\u0003") {
          stdin.setRawMode(false);
          reject(new Error("Cancelled"));
          return;
        }
        if (char === "\r" || char === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (char === "\u007f") value = value.slice(0, -1);
        else value += char;
      }
    };
    stdin.on("data", onData);
  });
}

const password = await readHidden("Owner password (at least 12 characters): ");
if (process.stdin.isTTY) {
  const repeated = await readHidden("Repeat password: ");
  if (repeated !== password) {
    console.error("The passwords differ.");
    process.exit(1);
  }
}
console.log(await hashPassword(password));

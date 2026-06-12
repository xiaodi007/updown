import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { decodeSuiPrivateKey } from "@mysten/sui/cryptography";
import { chainConfig } from "./config.js";

/** Load signer from env (SUI_PRIVATE_KEY) or the local sui CLI keystore by address. */
export function loadKeypair(): Ed25519Keypair {
  if (chainConfig.privateKey) {
    const { secretKey } = decodeSuiPrivateKey(chainConfig.privateKey);
    return Ed25519Keypair.fromSecretKey(secretKey);
  }
  const wanted = chainConfig.keystoreAddress?.toLowerCase();
  if (!wanted) {
    throw new Error("Set SUI_PRIVATE_KEY or SUI_KEYSTORE_ADDRESS in env");
  }
  const keystorePath = join(homedir(), ".sui", "sui_config", "sui.keystore");
  const entries = JSON.parse(readFileSync(keystorePath, "utf8")) as string[];
  for (const entry of entries) {
    const raw = Buffer.from(entry, "base64");
    if (raw[0] !== 0) continue; // 0 = ed25519 flag
    const kp = Ed25519Keypair.fromSecretKey(raw.subarray(1));
    if (kp.getPublicKey().toSuiAddress().toLowerCase() === wanted) return kp;
  }
  throw new Error(`Address ${wanted} not found in sui keystore (ed25519 only)`);
}

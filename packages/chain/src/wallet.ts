import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { decodeSuiPrivateKey } from "@mysten/sui/cryptography";
import { chainConfig } from "./config.js";

export interface LoadKeypairOptions {
  privateKey?: string;
  keystoreAddress?: string;
  label?: string;
}

/** Load signer from env private key or the local sui CLI keystore by address. */
export function loadKeypair(opts: LoadKeypairOptions = {}): Ed25519Keypair {
  const privateKey = opts.privateKey ?? chainConfig.privateKey;
  const keystoreAddress = opts.keystoreAddress ?? chainConfig.keystoreAddress;
  const label = opts.label ?? "signer";

  if (privateKey) {
    const { secretKey } = decodeSuiPrivateKey(privateKey);
    return Ed25519Keypair.fromSecretKey(secretKey);
  }
  const wanted = keystoreAddress?.toLowerCase();
  if (!wanted) {
    throw new Error(`Set private key or keystore address env for ${label}`);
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

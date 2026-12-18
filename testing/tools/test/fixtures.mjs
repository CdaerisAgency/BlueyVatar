// Real-shaped values (made up, never the QA account's): a 24-character did:plc, a 59-character CID, image
// signatures of 22 characters with and without digits, and a SHA-256 hash.
export const DID = "did:plc:abcdefghijklmnopqrstuvwx";
export const ENC_DID = encodeURIComponent(DID);
export const CID = "bafkreiabcdefghijklmnopqrstuvwxyz234567abcdefghijklmnopqrstu";
export const SIGS = ["NVfdEBiZpmjrNkIVpqLVaw", "59cr2zI7mQtN3KXFcF1QQA"];
export const HASH = "733e386e3d66221dd61e13f26706551422c9b4325825320cecccb464e3b6c0e2";

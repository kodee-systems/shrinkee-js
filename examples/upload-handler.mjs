import express from "express";
import multer from "multer";
import { ShrinkeeClient } from "@shrinkee/sdk";

const client = new ShrinkeeClient({ apiKey: process.env.SHRINKEE_API_KEY });
const app = express();

const upload = multer({ limits: { fileSize: 50 * 1024 * 1024 } });

app.post("/upload", upload.single("image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Send an image in the field 'image'" });

  try {
    const result = await client.optimize({ file: req.file.buffer, format: "webp" });
    res.type(result.contentType).send(Buffer.from(result.bytes));
  } catch (error) {
    console.error(error);
    const badImage = error.status === 413 || error.status === 422;
    res.status(badImage ? error.status : 502).json({ error: "The image could not be processed" });
  }
});

// Multer rejects a file over the limit before the handler runs.
app.use((error, req, res, next) => {
  if (error.code !== "LIMIT_FILE_SIZE") return next(error);
  res.status(413).json({ error: "The image is larger than 50 MiB" });
});

app.listen(3000);

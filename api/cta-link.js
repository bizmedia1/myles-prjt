
const https = require("https");

const OWNER = process.env.GITHUB_OWNER;
const REPO = process.env.GITHUB_REPO;
const TOKEN = process.env.GITHUB_TOKEN;
const BRANCH = process.env.GITHUB_BRANCH || "main";

const ADMIN_PASSWORD = process.env.CTA_ADMIN_PASSWORD;
const FILE_PATH = "data/cta-link.json";

function githubRequest(method, path, body) {
  return new Promise((resolve, reject) => {
    if (!OWNER || !REPO || !TOKEN) {
      return reject(new Error("GitHub storage is not configured."));
    }

    const payload = body ? JSON.stringify(body) : null;

    const request = https.request({
      hostname: "api.github.com",
      path,
      method,
      headers: {
        "User-Agent": "MYLES-CTA-MANAGER",
        "Accept": "application/vnd.github+json",
        "Authorization": `Bearer ${TOKEN}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(payload ? {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload)
        } : {})
      }
    }, response => {
      let data = "";

      response.on("data", chunk => data += chunk);

      response.on("end", () => {
        let parsed = {};

        try {
          parsed = data ? JSON.parse(data) : {};
        } catch {}

        if (response.statusCode >= 200 && response.statusCode < 300) {
          resolve(parsed);
        } else {
          const error = new Error(
            parsed.message || "GitHub request failed."
          );
          error.statusCode = response.statusCode;
          reject(error);
        }
      });
    });

    request.on("error", reject);

    if (payload) request.write(payload);
    request.end();
  });
}

async function readSavedLink() {
  try {
    const file = await githubRequest(
      "GET",
      `/repos/${OWNER}/${REPO}/contents/${FILE_PATH}?ref=${encodeURIComponent(BRANCH)}`
    );

    const content = Buffer.from(
      file.content || "",
      "base64"
    ).toString("utf8");

    const parsed = JSON.parse(content);

    return {
      url: typeof parsed.url === "string" ? parsed.url : "",
      sha: file.sha
    };

  } catch (error) {
    if (error.statusCode === 404) {
      return { url: "", sha: null };
    }

    throw error;
  }
}

async function saveLink(url, sha) {
  const content = Buffer.from(
    JSON.stringify({ url, updatedAt: new Date().toISOString() }, null, 2)
  ).toString("base64");

  return githubRequest(
    "PUT",
    `/repos/${OWNER}/${REPO}/contents/${FILE_PATH}`,
    {
      message: "Update landing page CTA link",
      content,
      branch: BRANCH,
      ...(sha ? { sha } : {})
    }
  );
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    try {
      const saved = await readSavedLink();

      return res.status(200).json({
        success: true,
        url: saved.url
      });
    } catch (error) {
      console.error("CTA link read error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to retrieve the saved CTA link."
      });
    }
  }

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed."
    });
  }

  if (!ADMIN_PASSWORD) {
    return res.status(500).json({
      success: false,
      message: "CTA admin password is not configured."
    });
  }

  const { password, url } = req.body || {};

  if (
    typeof password !== "string" ||
    password.length !== ADMIN_PASSWORD.length ||
    !require("crypto").timingSafeEqual(
      Buffer.from(password),
      Buffer.from(ADMIN_PASSWORD)
    )
  ) {
    return res.status(401).json({
      success: false,
      message: "Incorrect admin password."
    });
  }

  if (typeof url !== "string" || url.length > 2048) {
    return res.status(400).json({
      success: false,
      message: "A valid destination URL is required."
    });
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(url.trim());
  } catch {
    return res.status(400).json({
      success: false,
      message: "Enter a valid destination URL."
    });
  }

  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    return res.status(400).json({
      success: false,
      message: "Only HTTP or HTTPS links are allowed."
    });
  }

  try {
    const current = await readSavedLink();

    await saveLink(parsedUrl.toString(), current.sha);

    return res.status(200).json({
      success: true,
      url: parsedUrl.toString()
    });

  } catch (error) {
    console.error("CTA link save error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to save the CTA link. Check your GitHub settings."
    });
  }
};

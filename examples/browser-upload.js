const input = document.querySelector("input[type=file]");

input.addEventListener("change", async () => {
  const form = new FormData();
  form.append("image", input.files[0]);

  const response = await fetch("/upload", { method: "POST", body: form });
  if (!response.ok) throw new Error(`Upload failed: ${response.status}`);

  document.querySelector("img").src = URL.createObjectURL(await response.blob());
});

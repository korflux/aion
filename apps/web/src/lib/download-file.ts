// Baixa no navegador um arquivo montado na página (o `.md` do doc, o `.txt` exportado do cofre): um link temporário com `download`, sem rota nem cache. A URL do
// objeto é revogada um segundo depois, porque revogar na hora cancelaria o download em alguns navegadores.
export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

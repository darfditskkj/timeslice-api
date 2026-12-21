# TimeSlice API

Backend Node.js separado para conectar ao frontend do TimeSlice hospedado no GitHub Pages.

## O que oferece

- `GET /api/download/capabilities`: identifica a API como TimeSlice.
- `POST /api/download/probe`: analisa vídeos de YouTube, Instagram e X/Twitter.
- `POST /api/download/jobs`: inicia um download.
- `GET /api/download/jobs/:id`: consulta progresso.
- `GET /api/download/jobs/:id/file`: entrega o arquivo pronto.
- `DELETE /api/download/jobs/:id`: cancela o download.
- `GET /health`: verificação simples de saúde.

Usa `yt-dlp` para obter mídia e FFmpeg para mesclar/converter áudio e vídeo.

## Deploy

### Recomendado: plataforma que aceite Dockerfile

O repositório já inclui um `Dockerfile` que instala Node.js, Python, yt-dlp e FFmpeg.

1. Crie um repositório GitHub chamado `timeslice-api`.
2. Envie todos os arquivos desta pasta para a raiz do repositório.
3. Na plataforma de hospedagem, crie um Web Service apontando para esse repositório.
4. Se houver opção de runtime, selecione Docker.
5. Se solicitar comandos manualmente, use:
   - Build: `npm install`
   - Start: `npm start`
6. Configure as variáveis de ambiente abaixo.
7. Faça o deploy e abra `https://SUA-API/health`.

> Se a plataforma não construir o Dockerfile, ela também precisa oferecer Python 3, yt-dlp e FFmpeg instalados. Apenas `npm install` não instala esses programas de sistema.

## Variáveis de ambiente

| Nome | Valor sugerido | Obrigatória |
|---|---|---|
| `ALLOWED_ORIGINS` | `https://darfditskkj.github.io` | Sim |
| `MAX_CONCURRENT_DOWNLOADS` | `1` | Não |
| `MAX_FILE_SIZE_MB` | `500` | Não |
| `JOB_TTL_MINUTES` | `30` | Não |
| `YTDLP_COOKIES_BASE64` | cookies em Base64 | Não |

Para permitir mais de uma origem, separe URLs por vírgula. Evite `*` em produção.

### Cookies (opcional)

Algumas plataformas podem exigir autenticação para determinados conteúdos. Se usar cookies, exporte um arquivo `cookies.txt` no formato Netscape e converta o conteúdo para Base64 antes de definir `YTDLP_COOKIES_BASE64`. Não coloque cookies no GitHub.

## Conectar ao TimeSlice

No site `https://darfditskkj.github.io/Timeslice-1.0/`:

1. Abra a aba Downloader.
2. Localize **API remota**.
3. Em tipo, selecione **TimeSlice** (ou Auto).
4. Cole somente a URL pública HTTPS do serviço, sem `/api` no final.
5. Clique em **Conectar**.

Exemplo de URL: `https://timeslice-api.seu-host.com`

## Teste rápido

Abra:

- `https://SUA-API/health`
- `https://SUA-API/api/download/capabilities`

A resposta deve ser JSON com a propriedade `data`.

## Limitações importantes

- Os trabalhos e a fila ficam em memória. Reiniciar o serviço apaga os trabalhos ativos.
- O armazenamento local pode ser efêmero em hospedagens gratuitas. Baixe o arquivo assim que ficar pronto.
- Um plano gratuito com pouca RAM/armazenamento pode não suportar vídeos grandes, FFmpeg ou vários downloads simultâneos.
- Hospedagem gratuita não significa disponibilidade 24/7 garantida.
- Use apenas para baixar conteúdo que você tem direito ou autorização para salvar e respeite os termos das plataformas.

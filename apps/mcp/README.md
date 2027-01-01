# @devocional/mcp

Servidor MCP (stdio) para controlar o Devocional Picgama pelo Claude. Ele não acessa o banco: fala com a API HTTP (`apps/api`), então funciona tanto com a API local quanto com a instância no CasaOS.

## Ferramentas

| Ferramenta | O que faz |
| --- | --- |
| `get_status` | Saúde da API, conexão do WhatsApp e agendador |
| `list_readings` / `get_reading` | Lista leituras (filtro `from`/`to`) ou mostra uma, com publicações |
| `create_reading` / `update_reading` / `delete_reading` | CRUD de leitura; `update_reading` muda só os campos passados e aceita `new_date` |
| `import_readings` | Importa várias leituras; datas já ocupadas são ignoradas |
| `upload_audio` / `delete_audio` | Anexa um áudio local à leitura ou o remove |
| `list_recipients` / `create_recipient` / `update_recipient` / `delete_recipient` | Grupos e contatos do WhatsApp |
| `send_reading` | Envia agora a leitura de uma data a destinatários escolhidos |
| `send_today_to_all` | Dispara agora o devocional de hoje para todos |
| `whatsapp_status` | Conexão do WhatsApp; devolve o QR code como imagem; `reconnect: true` força nova sessão |
| `set_scheduler` | Liga ou desliga o envio automático diário |

As ferramentas que apagam ou enviam mensagem vêm marcadas (`destructiveHint` / `openWorldHint`), e o Claude Code pede confirmação antes de usá-las.

## Configuração

O servidor já está registrado em `.mcp.json` na raiz. Ao abrir o Claude Code no repositório, aprove o servidor `devocional` (ou rode `/mcp`).

Variáveis de ambiente, lidas do shell em que o Claude Code foi aberto:

| Variável | Padrão | Uso |
| --- | --- | --- |
| `DEVOCIONAL_API_URL` | `http://localhost:4000` | URL da API. No CasaOS: `http://<host>:4000` ou, pelo Nginx da UI, `http://<host>:31902/api` |
| `DEVOCIONAL_API_TOKEN` | `AUTH_TOKEN` do `.env` | Token bearer da API |
| `DEVOCIONAL_ADMIN_USER` / `DEVOCIONAL_ADMIN_PASSWORD` | `ADMIN_USER` / `ADMIN_PASSWORD` do `.env` | Alternativa ao token: o MCP faz login e renova o token se a API reiniciar |

Sem as variáveis `DEVOCIONAL_*`, o servidor lê o `.env` da raiz, o mesmo da API. Para apontar para o CasaOS, por exemplo:

```bash
export DEVOCIONAL_API_URL=http://<host-do-casaos>:4000
export DEVOCIONAL_API_TOKEN=<seu-token>
claude
```

Não coloque token nem senha no `.mcp.json`: ele é versionado.

## Desenvolvimento

```bash
yarn workspace @devocional/mcp test
yarn workspace @devocional/mcp lint
yarn workspace @devocional/mcp build   # gera dist/, usado por `yarn workspace @devocional/mcp start`
```

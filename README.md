# NetSolutions Consultoria — Gestão de Empresas, Dispositivos, Pure-FTPd & MikroTik

Sistema web completo para gerenciar clientes de consultoria de redes/TI, inventário de equipamentos, integração com **Pure-FTPd (MySQL)**, rastreamento automático de backups e geração de scripts de **pré-configuração MikroTik (.rsc)**.

## Funcionalidades

- **Login seguro + 2FA Google Authenticator (TOTP)**:
  - Autenticação por e-mail/senha + código de 6 dígitos do Google Authenticator.
  - Fluxo automático de pareamento (QR Code + chave manual) no primeiro acesso.
- **Cadastro de Empresas**:
  - Dados do cliente, contato, observações e provisionamento automático de conta FTP no Pure-FTPd.
- **Cadastro de Dispositivos por Empresa**:
  - IP, usuário, senha (criptografada com **AES-256-GCM** no banco), marca, modelo, versão RouterOS (v6/v7), portas Winbox/SSH, **VPN GRE** (Sim/Não + IP remoto/túnel/interface), **Community SNMP** e **data do último backup**.
- **Integração Pure-FTPd (MySQL) + Scanner de Backups**:
  - Cria, ativa/desativa e exclui usuários diretamente na tabela MySQL do Pure-FTPd (tabela, colunas e algoritmo de hash `md5`/`sha256`/`cleartext` configuráveis via `.env`).
  - Varre periodicamente a pasta de backups do FTP para atualizar automaticamente a data do último backup de cada equipamento e permite baixar os arquivos `.backup`/`.rsc` pela interface web.
- **Pré-Config MikroTik (`.rsc`)**:
  - Gera script pronto para copiar ou baixar (`.rsc`), compatível com **RouterOS v6 e v7**, incluindo:
    - Identidade, fuso horário (`America/Sao_Paulo`) e NTP Brasil (`a.st1.ntp.br`).
    - DNS (`1.1.1.1, 8.8.8.8`) com bloqueio na WAN.
    - Monitoramento SNMP com a community cadastrada.
    - Túnel VPN GRE + regra de firewall (quando marcado no dispositivo).
    - Hardening inicial (desativa telnet, ftp, www, api, bandwidth-server, upnp, proxy).
    - **Backup agendado automático** (gera `.backup` + `.rsc`, envia via FTP ao Pure-FTPd e limpa os arquivos temporários da flash).

---

## Como rodar na sua máquina (Desenvolvimento)

1. Instale as dependências:
   ```bash
   npm install
   npm run install:all
   ```
2. Copie o arquivo de ambiente (se ainda não existir `.env`):
   ```bash
   cp .env.example .env
   ```
3. Inicie o backend e o frontend juntos:
   ```bash
   npm run dev
   ```
4. Acesse **http://localhost:5173**
   - Login inicial (definido no `.env`): `admin@consultoria.local` / `Admin@123`
   - No primeiro login, escaneie o QR Code no **Google Authenticator** e digite o código de 6 dígitos.

---

## Como exportar e subir na VPS (Produção)

### Opção 1 — Docker Compose (Recomendado)

1. Na VPS, clone o repositório:
   ```bash
   git clone https://github.com/brunogmenezes/backup.git
   cd backup
   cp .env.example .env
   ```
2. Edite o `.env` para produção:
   - Troque `JWT_SECRET` e `ENCRYPTION_KEY` (use `openssl rand -hex 32`).
   - Defina `DB_CLIENT=mysql` e preencha `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`.
   - Ative `PUREFTP_ENABLED=true`, preencha `PUREFTP_SERVER_HOST`, as credenciais MySQL do Pure-FTPd e ajuste `PUREFTP_TABLE`, colunas e `PUREFTP_CRYPT` conforme o seu `/etc/pure-ftpd/db/mysql.conf`.
   - Ajuste o volume no `docker-compose.yml` (`/home/ftpusers:/backups_ftp`) para apontar para o diretório real dos backups do Pure-FTPd.
3. Suba o container:
   ```bash
   docker compose up -d --build
   ```
4. Configure um proxy reverso **Nginx + Certbot (HTTPS)** apontando para `127.0.0.1:3001`.

### Opção 2 — Node.js + PM2 diretamente na VPS

```bash
npm install
npm run install:all
npm run build
pm2 start backend/dist/index.js --name netsolutions
pm2 save
```

O próprio backend em produção serve a interface web compilada (`frontend/dist`) na porta `3001`.

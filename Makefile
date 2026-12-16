PORT ?= 3000
DIST_DIR := dist

.PHONY: all build server clean

all: build

build:
	@if [ ! -d node_modules ]; then \
		echo "Installing dependencies..."; \
		npm install; \
	fi
	npm run build
	@echo "Build complete: $(DIST_DIR)/"

server:
	@if [ ! -d "$(DIST_DIR)" ]; then \
		echo "$(DIST_DIR)/ not found. Running build first..."; \
		$(MAKE) build; \
	fi
	@if command -v python3 >/dev/null 2>&1; then \
		echo "Starting MindLeaf via python3 at http://localhost:$(PORT)/"; \
		python3 -m http.server $(PORT) --bind 127.0.0.1 --directory "$(DIST_DIR)"; \
	elif command -v python >/dev/null 2>&1; then \
		echo "Starting MindLeaf via python at http://localhost:$(PORT)/"; \
		python -m http.server $(PORT) --bind 127.0.0.1 --directory "$(DIST_DIR)"; \
	elif command -v node >/dev/null 2>&1; then \
		echo "Starting MindLeaf via node at http://localhost:$(PORT)/"; \
		PORT="$(PORT)" DIST_DIR="$(DIST_DIR)" node -e '\
			const http = require("http"); \
			const fs = require("fs"); \
			const path = require("path"); \
			const port = Number(process.env.PORT || 3000); \
			const root = path.resolve(process.env.DIST_DIR || "dist"); \
			const mime = { \
				".html": "text/html; charset=utf-8", \
				".js": "application/javascript; charset=utf-8", \
				".mjs": "application/javascript; charset=utf-8", \
				".css": "text/css; charset=utf-8", \
				".json": "application/json; charset=utf-8", \
				".webmanifest": "application/manifest+json; charset=utf-8", \
				".svg": "image/svg+xml", \
				".png": "image/png", \
				".jpg": "image/jpeg", \
				".ico": "image/x-icon", \
				".woff2": "font/woff2" \
			}; \
			http.createServer((req, res) => { \
				const urlPath = decodeURIComponent((req.url || "/").split("?")[0]); \
				let filePath = path.resolve(root, "." + urlPath); \
				if (filePath !== root && !filePath.startsWith(root + path.sep)) { \
					res.writeHead(403); res.end("Forbidden"); return; \
				} \
				if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) { \
					filePath = path.join(filePath, "index.html"); \
				} \
				if (!fs.existsSync(filePath)) { \
					filePath = path.join(root, "index.html"); \
				} \
				const ext = path.extname(filePath).toLowerCase(); \
				res.writeHead(200, { "Content-Type": mime[ext] || "application/octet-stream" }); \
				fs.createReadStream(filePath).pipe(res); \
			}).listen(port, "127.0.0.1", () => { \
				console.log("MindLeaf running at http://localhost:" + port + "/"); \
			});' ; \
	else \
		echo "Error: python3, python, or node is required to run the server." >&2; \
		exit 1; \
	fi

clean:
	rm -rf "$(DIST_DIR)"

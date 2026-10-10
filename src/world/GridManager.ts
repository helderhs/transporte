import Phaser from 'phaser';

export class GridManager {
    private scene: Phaser.Scene;
    
    // Isometric Tile Dimensions
    public readonly TILE_W = 64;
    public readonly TILE_H = 32;
    public readonly TILE_DEPTH = 10;
    
    private cols = 30;
    private rows = 30;
    
    private graphics!: Phaser.GameObjects.Graphics;
    private environment: number[][] = [];
    private tracks: Map<string, string> = new Map();

    constructor(scene: Phaser.Scene) {
        this.scene = scene;
        this.graphics = this.scene.add.graphics();
        
        this.generateEnvironment();
        this.renderWorld();
    }

    private generateEnvironment() {
        for (let y = 0; y < this.rows; y++) {
            this.environment[y] = [];
            for (let x = 0; x < this.cols; x++) {
                // 0: Grass, 1: Tree
                this.environment[y][x] = Math.random() < 0.1 ? 1 : 0;
            }
        }
    }

    // Convert Map (Grid) coordinates to Screen (Pixel) coordinates
    public mapToScreen(mapX: number, mapY: number) {
        const screenX = (mapX - mapY) * (this.TILE_W / 2);
        const screenY = (mapX + mapY) * (this.TILE_H / 2);
        return { x: screenX, y: screenY };
    }

    // Convert Screen (Pixel) coordinates to Map (Grid) coordinates
    public screenToMap(screenX: number, screenY: number) {
        const mapX = (screenX / (this.TILE_W / 2) + screenY / (this.TILE_H / 2)) / 2;
        const mapY = (screenY / (this.TILE_H / 2) - screenX / (this.TILE_W / 2)) / 2;
        return { x: Math.floor(mapX), y: Math.floor(mapY) };
    }

    public getTrack(x: number, y: number) {
        return this.tracks.get(`${x},${y}`);
    }

    public placeTrack(mapX: number, mapY: number, tool: string) {
        if (mapX < 0 || mapX >= this.cols || mapY < 0 || mapY >= this.rows) return;
        
        const key = `${mapX},${mapY}`;
        
        if (tool === 'bulldoze') {
            this.tracks.delete(key);
            this.environment[mapY][mapX] = 0; // Remove tree
        } else if (tool.startsWith('track')) {
            this.environment[mapY][mapX] = 0; // Clear environment
            this.tracks.set(key, tool);
        }

        this.renderWorld(); // Re-render the whole world for proper depth sorting
    }

    public renderWorld() {
        this.graphics.clear();
        
        // In Isometric, we must render back-to-front for proper depth sorting (Painter's Algorithm)
        for (let y = 0; y < this.rows; y++) {
            for (let x = 0; x < this.cols; x++) {
                this.drawTile(x, y);
            }
        }
    }

    private drawTile(mapX: number, mapY: number) {
        const { x, y } = this.mapToScreen(mapX, mapY);
        
        const w2 = this.TILE_W / 2;
        const h2 = this.TILE_H / 2;
        const d = this.TILE_DEPTH;

        // Draw 3D Block Base (Dirt Faces)
        // Left Face
        this.graphics.fillStyle(0x5c4033, 1);
        this.graphics.beginPath();
        this.graphics.moveTo(x - w2, y);
        this.graphics.lineTo(x, y + h2);
        this.graphics.lineTo(x, y + h2 + d);
        this.graphics.lineTo(x - w2, y + d);
        this.graphics.closePath();
        this.graphics.fillPath();
        this.graphics.strokePath();

        // Right Face
        this.graphics.fillStyle(0x8b5a2b, 1);
        this.graphics.beginPath();
        this.graphics.moveTo(x, y + h2);
        this.graphics.lineTo(x + w2, y);
        this.graphics.lineTo(x + w2, y + d);
        this.graphics.lineTo(x, y + h2 + d);
        this.graphics.closePath();
        this.graphics.fillPath();
        this.graphics.strokePath();

        // Top Face (Grass)
        this.graphics.fillStyle(0x4ade80, 1); // Nice bright grass
        this.graphics.lineStyle(1, 0x22c55e, 0.5);
        this.graphics.beginPath();
        this.graphics.moveTo(x, y - h2);
        this.graphics.lineTo(x + w2, y);
        this.graphics.lineTo(x, y + h2);
        this.graphics.lineTo(x - w2, y);
        this.graphics.closePath();
        this.graphics.fillPath();
        this.graphics.strokePath();

        // Draw Environment/Track on top of the tile
        const track = this.tracks.get(`${mapX},${mapY}`);
        const env = this.environment[mapY][mapX];

        if (track) {
            this.drawTrack(x, y, track);
        } else if (env === 1) { // Tree
            this.drawTree(x, y);
        }
    }

    private drawTrack(x: number, y: number, type: string) {
        const w2 = this.TILE_W / 2;
        const h2 = this.TILE_H / 2;
        
        this.graphics.lineStyle(4, 0x4b5563, 1); // Track bed
        
        if (type === 'track-straight') {
            // Draw isometric diagonal line (NW to SE)
            this.graphics.beginPath();
            this.graphics.moveTo(x - w2 + 8, y - h2 + 4);
            this.graphics.lineTo(x + w2 - 8, y + h2 - 4);
            this.graphics.strokePath();
        } else {
            // SW to NE
            this.graphics.beginPath();
            this.graphics.moveTo(x - w2 + 8, y + h2 - 4);
            this.graphics.lineTo(x + w2 - 8, y - h2 + 4);
            this.graphics.strokePath();
        }
    }

    private drawTree(x: number, y: number) {
        // Simple isometric pine tree
        this.graphics.fillStyle(0x166534, 1); // Dark green
        this.graphics.lineStyle(1, 0x14532d, 1);
        
        // Base triangle
        this.graphics.fillTriangle(x, y - 20, x - 12, y + 5, x + 12, y + 5);
        this.graphics.strokeTriangle(x, y - 20, x - 12, y + 5, x + 12, y + 5);
        
        // Top triangle
        this.graphics.fillStyle(0x22c55e, 1); // Lighter green
        this.graphics.fillTriangle(x, y - 35, x - 10, y - 5, x + 10, y - 5);
        this.graphics.strokeTriangle(x, y - 35, x - 10, y - 5, x + 10, y - 5);
    }
}

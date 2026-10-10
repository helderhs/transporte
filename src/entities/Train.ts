import Phaser from 'phaser';
import { GridManager } from '../world/GridManager';

export class Train {
    private scene: Phaser.Scene;
    private gridManager: GridManager;
    private graphics: Phaser.GameObjects.Graphics;
    
    public currentTile: { x: number, y: number };
    private pixelPosition: { x: number, y: number };

    constructor(scene: Phaser.Scene, gridManager: GridManager, startX: number, startY: number) {
        this.scene = scene;
        this.gridManager = gridManager;
        this.currentTile = { x: startX, y: startY };
        
        // Start exactly in the center of the isometric tile
        this.pixelPosition = this.gridManager.mapToScreen(startX, startY);

        this.graphics = this.scene.add.graphics();
        this.graphics.setDepth(20); // Render above everything
        
        // Train will be implemented in the next iteration for Isometric
        // Just drawing a simple box for now to avoid TS errors
        this.scene.events.on('update', this.update, this);
    }

    update() {
        this.graphics.clear();
        this.graphics.fillStyle(0xe74c3c, 1);
        this.graphics.lineStyle(2, 0x000000, 1);
        
        // Draw isometric box for train
        const x = this.pixelPosition.x;
        const y = this.pixelPosition.y - this.gridManager.TILE_H/2; // Hover slightly above track
        const w2 = 12;
        const h2 = 6;
        const d = 16;
        
        // Left
        this.graphics.fillStyle(0xc0392b, 1);
        this.graphics.beginPath();
        this.graphics.moveTo(x - w2, y);
        this.graphics.lineTo(x, y + h2);
        this.graphics.lineTo(x, y + h2 - d);
        this.graphics.lineTo(x - w2, y - d);
        this.graphics.fillPath();

        // Right
        this.graphics.fillStyle(0xe74c3c, 1);
        this.graphics.beginPath();
        this.graphics.moveTo(x, y + h2);
        this.graphics.lineTo(x + w2, y);
        this.graphics.lineTo(x + w2, y - d);
        this.graphics.lineTo(x, y + h2 - d);
        this.graphics.fillPath();

        // Top
        this.graphics.fillStyle(0xff7979, 1);
        this.graphics.beginPath();
        this.graphics.moveTo(x, y - h2 - d);
        this.graphics.lineTo(x + w2, y - d);
        this.graphics.lineTo(x, y + h2 - d);
        this.graphics.lineTo(x - w2, y - d);
        this.graphics.fillPath();
    }
}

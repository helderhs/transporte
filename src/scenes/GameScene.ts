import Phaser from 'phaser';
import { GridManager } from '../world/GridManager';
// Train will be re-added in the next iteration for Isometric movement

export class GameScene extends Phaser.Scene {
    private gridManager!: GridManager;
    private currentTool: string = 'select';
    
    private isDragging = false;
    private cursorGraphics!: Phaser.GameObjects.Graphics;

    constructor() {
        super({ key: 'GameScene' });
    }

    create() {
        this.gridManager = new GridManager(this);

        const cam = this.cameras.main;
        // Center camera on the middle of the isometric grid (roughly y = 0)
        cam.centerOn(0, 0); 
        cam.setZoom(1);

        this.cursorGraphics = this.add.graphics();
        this.cursorGraphics.setDepth(10);
        
        this.setupInput();
        this.setupUI();
    }

    private setupInput() {
        const cam = this.cameras.main;

        this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
            if (this.currentTool === 'select') {
                this.isDragging = true;
            } else {
                this.applyTool(pointer);
            }
        });

        this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
            if (this.isDragging && pointer.isDown) {
                cam.scrollX -= (pointer.x - pointer.prevPosition.x) / cam.zoom;
                cam.scrollY -= (pointer.y - pointer.prevPosition.y) / cam.zoom;
            } else if (pointer.isDown && this.currentTool !== 'select') {
                this.applyTool(pointer);
            }

            this.updateCursor(pointer.worldX, pointer.worldY);
        });

        this.input.on('pointerup', () => {
            this.isDragging = false;
        });

        this.input.on('wheel', (_p: any, _g: any, _dx: number, deltaY: number) => {
            const newZoom = Phaser.Math.Clamp(cam.zoom - deltaY * 0.001, 0.2, 3);
            cam.setZoom(newZoom);
        });
    }

    private updateCursor(worldX: number, worldY: number) {
        this.cursorGraphics.clear();
        if (this.currentTool === 'select' || this.currentTool === 'train') return;

        // Convert Mouse Screen coordinates to Isometric Grid coordinates
        const { x: mapX, y: mapY } = this.gridManager.screenToMap(worldX, worldY);
        
        // Convert back to Screen coordinates to draw the highlight exactly on the diamond
        const { x: screenX, y: screenY } = this.gridManager.mapToScreen(mapX, mapY);
        
        const w2 = this.gridManager.TILE_W / 2;
        const h2 = this.gridManager.TILE_H / 2;

        const color = this.currentTool === 'bulldoze' ? 0xe74c3c : 0x3498db;

        // Draw isometric diamond highlight
        this.cursorGraphics.lineStyle(2, color, 1);
        this.cursorGraphics.fillStyle(color, 0.3);
        this.cursorGraphics.beginPath();
        this.cursorGraphics.moveTo(screenX, screenY - h2);
        this.cursorGraphics.lineTo(screenX + w2, screenY);
        this.cursorGraphics.lineTo(screenX, screenY + h2);
        this.cursorGraphics.lineTo(screenX - w2, screenY);
        this.cursorGraphics.closePath();
        this.cursorGraphics.fillPath();
        this.cursorGraphics.strokePath();
    }

    private applyTool(pointer: Phaser.Input.Pointer) {
        const { x: mapX, y: mapY } = this.gridManager.screenToMap(pointer.worldX, pointer.worldY);
        
        if (this.currentTool.startsWith('track') || this.currentTool === 'bulldoze') {
            this.gridManager.placeTrack(mapX, mapY, this.currentTool);
        }
    }

    private setupUI() {
        const buttons = document.querySelectorAll('.tool-btn');
        buttons.forEach(btn => {
            btn.addEventListener('click', (e) => {
                buttons.forEach(b => b.classList.remove('active'));
                const target = e.currentTarget as HTMLElement;
                target.classList.add('active');
                
                this.currentTool = target.id.replace('btn-', '');
                
                if (this.currentTool === 'select' || this.currentTool === 'train') {
                    this.cursorGraphics.clear();
                }
            });
        });
    }
}

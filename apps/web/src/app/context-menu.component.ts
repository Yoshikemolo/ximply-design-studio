import { NgTemplateOutlet } from '@angular/common';
import { AfterViewInit, Component, ElementRef, EventEmitter, HostListener, Input, OnChanges, OnDestroy, Output, signal } from '@angular/core';

export interface ContextMenuEntry {
  id: string;
  label: string;
  section: string;
  disabled?: boolean;
  shortcut?: string;
  /** Deleting entries are drawn in red with the trash icon. */
  destructive?: boolean;
  /** Whether what the entry turns on and off is on. */
  checked?: boolean;
  /** Entries of a menu that opens beside this one. */
  children?: ContextMenuEntry[];
}

@Component({
  selector: 'xds-context-menu',
  standalone: true,
  imports: [NgTemplateOutlet],
  templateUrl: './context-menu.component.html',
})
export class ContextMenuComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input({ required: true }) entries: readonly ContextMenuEntry[] = [];
  @Input({ required: true }) label = '';
  @Input() x = 0;
  @Input() y = 0;
  @Output() readonly action = new EventEmitter<string>();
  @Output() readonly dismiss = new EventEmitter<void>();
  readonly position = signal({ x: 0, y: 0 });
  /** The entry whose own menu is open beside it, and where that menu stands. */
  readonly open = signal<{ entry: ContextMenuEntry; x: number; y: number } | null>(null);
  private previousFocus: HTMLElement | null = null;
  private ready = false;
  private dismissed = false;

  constructor(private readonly host: ElementRef<HTMLElement>) {}

  ngAfterViewInit(): void {
    this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.ready = true;
    this.place();
    this.buttons()[0]?.focus();
    if (!this.buttons().length) this.menu()?.focus();
  }

  ngOnChanges(): void {
    this.open.set(null);
    if (this.ready) this.place();
  }

  ngOnDestroy(): void {
    const focused = document.activeElement;
    if (focused === document.body || (focused instanceof Node && this.host.nativeElement.contains(focused))) {
      this.previousFocus?.isConnected && this.previousFocus.focus();
    }
  }

  @HostListener('window:resize')
  place(): void {
    const bounds = this.menu()?.getBoundingClientRect();
    const margin = 8;
    this.position.set({
      x: Math.max(margin, Math.min(this.x, window.innerWidth - (bounds?.width ?? 0) - margin)),
      y: Math.max(margin, Math.min(this.y, window.innerHeight - (bounds?.height ?? 0) - margin)),
    });
  }

  /** Opens the menu of an entry beside it, on the side with room; moving over an entry without one closes it. */
  expand(entry: ContextMenuEntry, button: EventTarget | null, focus = false): void {
    if (!entry.children || entry.disabled) { this.open.set(null); return; }
    if (this.open()?.entry.id !== entry.id) {
      const box = (button as HTMLElement).getBoundingClientRect();
      this.open.set({ entry, x: box.right, y: box.top });
      setTimeout(() => {
        const bounds = this.submenu()?.getBoundingClientRect(), now = this.open(), margin = 8;
        if (!bounds || now?.entry.id !== entry.id) return;
        const right = box.right + bounds.width + margin <= window.innerWidth, left = box.left - bounds.width >= margin;
        this.open.set({ entry, x: right ? box.right : left ? box.left - bounds.width : Math.max(margin, window.innerWidth - bounds.width - margin), y: Math.max(margin, Math.min(box.top, window.innerHeight - bounds.height - margin)) });
        if (focus) this.buttons(this.submenu())[0]?.focus();
      });
    } else if (focus) this.buttons(this.submenu())[0]?.focus();
  }

  /** The mouse over an entry of the first menu. A finger has no hover: it opens a menu by pressing its entry. */
  over(event: PointerEvent): void {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('button[data-entry]') : null;
    const entry = button && this.entries.find((item) => item.id === button.dataset['entry']);
    if (entry && event.pointerType === 'mouse') this.expand(entry, button);
  }

  choose(entry: ContextMenuEntry, event: Event): void {
    // A press made with the keyboard has no click count: the focus follows it into the menu.
    if (entry.children) this.expand(entry, event.currentTarget, (event as MouseEvent).detail === 0);
    else this.activate(entry);
  }

  activate(entry: ContextMenuEntry): void {
    if (entry.disabled || entry.children || this.dismissed) return;
    this.action.emit(entry.id);
    this.close();
  }

  close(): void {
    if (this.dismissed) return;
    this.dismissed = true;
    this.dismiss.emit();
  }

  @HostListener('document:pointerdown', ['$event'])
  @HostListener('document:click', ['$event'])
  outside(event: Event): void {
    if (event.target instanceof Node && !this.host.nativeElement.contains(event.target)) this.close();
  }

  @HostListener('keydown', ['$event'])
  key(event: KeyboardEvent): void {
    // Keep editing shortcuts outside the menu from handling its navigation keys.
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      this.close();
      return;
    }
    // Delete with the menu open does what its entry does, when the menu has one with that key.
    if (event.key === 'Delete' || event.key === 'Backspace') {
      const entry = this.entries.find((item) => item.id === 'delete' && item.shortcut);
      if (entry) { event.preventDefault(); this.activate(entry); }
      return;
    }
    const inner = this.submenu(), inside = !!inner?.contains(document.activeElement);
    if (event.key === 'ArrowLeft' && inside) {
      event.preventDefault();
      const id = this.open()?.entry.id;
      this.open.set(null);
      this.menu()?.querySelector<HTMLButtonElement>(`button[data-entry="${id}"]`)?.focus();
      return;
    }
    if (event.key === 'ArrowRight' && !inside) {
      const button = document.activeElement as HTMLElement | null, entry = this.entries.find((item) => item.children && item.id === button?.dataset['entry']);
      if (entry) { event.preventDefault(); this.expand(entry, button, true); }
      return;
    }
    const buttons = this.buttons(inside ? inner : this.menu());
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if (!buttons.length) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
  }

  private menu(): HTMLElement | null {
    return this.host.nativeElement.querySelector('[role="menu"]');
  }

  private submenu(): HTMLElement | null {
    return this.host.nativeElement.querySelector('.context-submenu');
  }

  private buttons(menu: HTMLElement | null = this.menu()): HTMLButtonElement[] {
    return Array.from(menu?.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]:not(:disabled)') ?? []);
  }
}

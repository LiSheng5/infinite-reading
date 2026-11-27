/*
 * src/screens/sidebar/index.js —— 阅读页侧边栏挂载
 *
 * 挂在 #side-drawer（index.html 里 #screen-game 的子节点，位于 .game-layout 之后）：
 * 抽屉是浮层（position: absolute），不参与阅读页的 flex 骨架，所以拆 / 合、双栏 / 堆叠 /
 * 沉浸等布局一行都不用改。开合 / 搜索 / 置顶的行为都在 src/app/sidebar.js。
 */
import { mountScreen } from '../_mount.js';
import Sidebar from './Sidebar.svelte';

mountScreen('side-drawer', Sidebar);

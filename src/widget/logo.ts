// Feetbag app icon per theme as inline SVG, matching assets/brand/*/feetbag-icon.svg on a 1024 grid.
// Built with createElementNS (no innerHTML) so the widget mounts on pages that enforce Trusted Types.
import type { FeedbackWidgetThemeName } from "./theme";

const NS = "http://www.w3.org/2000/svg";
const BAG = "M 541 134 C 535 134 534 135 526 137 C 518 140 507 146 498 152 C 485 161 478 164 471 164 C 465 164 462 163 451 157 C 431 147 418 144 402 147 C 379 152 357 170 351 189 C 347 200 349 210 358 223 C 361 227 362 229 378 249 C 389 262 401 279 405 285 C 409 290 408 290 428 297 C 447 304 449 304 449 300 C 449 297 440 278 431 260 C 427 252 424 245 423 244 C 423 241 426 237 430 237 C 432 237 434 238 439 244 C 450 256 463 279 471 301 C 473 308 473 309 475 310 C 479 312 510 316 539 318 C 555 319 555 319 558 313 C 568 296 593 271 605 264 C 609 262 610 262 612 266 C 615 271 615 272 608 280 C 600 289 594 298 584 311 C 582 314 582 316 584 317 C 586 318 636 314 639 312 C 640 312 644 308 649 304 C 659 296 672 286 687 275 C 695 269 704 262 710 257 C 713 254 719 247 721 244 C 732 228 731 207 718 192 C 712 184 708 180 701 177 C 685 168 667 167 644 175 C 627 180 624 181 619 179 C 612 177 611 175 603 165 C 594 152 586 145 577 141 C 566 135 555 133 541 134 M 709 308 C 689 311 665 319 652 328 C 650 329 648 330 647 330 C 646 330 642 331 639 332 C 594 340 545 341 499 335 C 469 331 447 326 421 315 C 416 313 411 310 409 310 C 396 304 382 314 382 329 C 382 338 386 346 393 350 C 397 353 406 357 413 361 C 453 377 512 384 581 380 C 607 379 629 376 644 372 L 651 371 656 374 C 688 390 725 429 743 465 C 747 473 747 472 745 476 C 742 484 742 496 747 505 C 753 515 766 522 778 520 C 788 518 795 512 799 501 C 801 496 801 486 799 481 C 795 470 787 463 777 461 C 773 460 773 460 770 455 C 769 452 766 448 765 446 C 764 444 761 440 760 438 C 759 435 756 431 754 429 C 749 421 748 419 749 419 C 749 419 753 419 757 419 C 784 421 805 412 815 394 C 827 374 821 347 799 330 C 786 319 770 312 749 308 C 739 307 718 307 709 308 M 715 336 C 710 337 701 338 698 338 C 685 341 670 346 670 348 C 670 348 672 350 674 351 C 677 353 681 355 683 356 C 727 383 743 389 765 388 C 776 388 780 387 785 382 C 799 369 783 348 753 340 C 741 337 728 336 715 336 M 369 361 C 346 370 318 390 297 411 C 238 471 204 560 219 617 C 226 643 243 665 265 676 C 276 681 279 681 290 676 C 302 671 310 668 323 666 C 330 665 351 665 360 666 C 379 669 401 677 426 688 C 434 693 450 700 460 704 C 466 706 476 710 484 712 C 531 725 584 722 644 702 C 703 682 732 659 740 625 C 746 596 739 550 721 506 C 716 493 715 492 710 482 C 696 452 676 423 656 401 C 647 392 647 392 641 393 C 630 396 611 399 600 400 C 592 400 592 402 597 410 C 604 423 612 442 615 454 C 618 466 618 467 614 468 C 610 469 607 466 596 447 C 582 424 569 405 566 403 L 564 402 549 402 C 525 403 503 402 483 399 C 477 398 473 398 472 398 C 469 398 457 410 443 425 C 421 448 423 447 418 444 C 413 441 413 440 418 430 C 423 420 432 408 440 399 C 443 395 443 393 442 393 C 441 392 437 391 432 390 C 410 383 393 374 379 362 C 375 359 373 359 369 361 M 354 683 C 353 684 343 700 332 720 C 326 731 317 746 317 747 C 315 749 313 748 304 741 C 297 735 282 726 275 723 C 245 711 216 717 201 737 C 192 751 193 770 206 787 C 219 804 247 825 281 843 C 315 860 335 862 351 851 C 362 843 371 826 379 797 C 381 790 384 781 390 770 C 391 767 393 762 395 758 C 397 754 400 746 403 741 C 412 720 417 710 417 708 C 418 705 418 704 411 701 C 395 693 375 686 361 683 C 355 682 356 682 354 683 M 643 721 C 631 725 611 730 593 733 C 583 735 583 735 582 736 C 580 738 581 739 586 749 C 592 759 593 761 607 786 C 612 794 615 800 615 801 C 616 803 614 804 608 807 C 582 819 568 835 567 854 C 567 871 578 883 596 888 C 624 895 670 881 719 851 C 726 847 727 845 736 839 C 760 821 772 804 773 787 C 774 768 763 753 746 748 C 729 743 713 747 688 761 C 681 765 680 766 677 762 C 676 760 673 756 671 752 C 667 746 652 723 650 720 C 649 719 647 719 643 721";
const DASHES = "M 217 297 C 206 300 202 313 208 321 C 209 322 212 328 216 334 C 233 363 234 364 239 366 C 245 368 251 367 256 363 C 261 358 262 349 259 344 C 258 343 255 337 251 331 C 241 312 235 302 233 301 C 229 297 222 295 217 297 M 157 365 C 147 369 144 382 151 390 C 153 393 160 396 190 411 C 201 415 205 416 211 413 C 219 408 220 395 214 388 C 212 387 186 373 173 366 C 166 363 162 363 157 365 M 176 449 C 146 454 147 454 143 457 C 134 466 140 481 153 481 C 157 482 190 475 195 473 C 199 471 202 465 202 460 C 201 454 198 449 193 448 C 189 446 188 446 176 449";
const MARK = `${BAG} ${DASHES}`;

type Shape = readonly [tag: string, attrs: Record<string, string>, children?: readonly Shape[]];

const stops = (colors: ReadonlyArray<readonly [offset: string, color: string]>): Shape[] =>
  colors.map(([offset, color]) => ["stop", { offset, "stop-color": color }]);

// Glowing gradient icon shared by the blue and green-gradient themes; ids are prefixed per theme.
function gradientIcon(id: string, tile: Parameters<typeof stops>[0], bag: Parameters<typeof stops>[0], glow: string, shade: string): Shape[] {
  return [
    ["defs", {}, [
      ["linearGradient", { id: `${id}-bg`, x1: "0", y1: "0", x2: "0", y2: "1" }, stops(tile)],
      ["linearGradient", { id: `${id}-bag`, x1: "0", y1: "0", x2: "0", y2: "1" }, stops(bag)],
      ["radialGradient", { id: `${id}-shade`, gradientUnits: "userSpaceOnUse", cx: "640", cy: "690", r: "300", gradientTransform: "translate(640 690) scale(1 .35) translate(-640 -690)" }, [
        ["stop", { offset: "0", "stop-color": shade }],
        ["stop", { offset: "1", "stop-color": shade, "stop-opacity": "0" }],
      ]],
      ["filter", { id: `${id}-glow`, x: "-20%", y: "-20%", width: "140%", height: "140%" }, [["feGaussianBlur", { stdDeviation: "16" }]]],
      ["clipPath", { id: `${id}-clip`, "clip-rule": "evenodd" }, [["path", { d: MARK }]]],
    ]],
    ["rect", { width: "1024", height: "1024", rx: "236", fill: `url(#${id}-bg)` }],
    ["path", { filter: `url(#${id}-glow)`, opacity: ".75", fill: glow, "fill-rule": "evenodd", d: MARK }],
    ["path", { fill: `url(#${id}-bag)`, "fill-rule": "evenodd", d: MARK }],
    ["rect", { x: "139", y: "133", width: "683", height: "757", fill: `url(#${id}-shade)`, "clip-path": `url(#${id}-clip)` }],
  ];
}

const ICONS: Record<FeedbackWidgetThemeName, readonly Shape[]> = {
  "green-gradient": gradientIcon(
    "afw-green-gradient",
    [["0", "#1c1c1c"], [".5", "#0e2414"], [".85", "#06501f"], ["1", "#00a83a"]],
    [["0", "#e4ffec"], ["1", "#8dffb0"]],
    "#00ff4e",
    "#00e046",
  ),
  green: [
    ["rect", { width: "1024", height: "1024", rx: "236", fill: "#1a1a1a" }],
    ["path", { fill: "#00ff4e", "fill-rule": "evenodd", d: BAG }],
    ["path", { fill: "#fff", d: DASHES }],
  ],
  blue: gradientIcon(
    "afw-blue",
    [["0", "#1a1b2f"], [".5", "#0f153e"], [".85", "#0b1274"], ["1", "#0a1dbc"]],
    [["0", "#ddeefd"], ["1", "#b2d1fc"]],
    "#4a78ff",
    "#4671fc",
  ),
};

function build([tag, attrs, children = []]: Shape): SVGElement {
  const element = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  element.append(...children.map(build));
  return element;
}

export function feetbagLogo(theme: FeedbackWidgetThemeName) {
  return build(["svg", { class: "afw-logo", viewBox: "0 0 1024 1024", "aria-hidden": "true" }, ICONS[theme]]) as SVGSVGElement;
}

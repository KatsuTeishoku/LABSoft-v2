#include <stdint.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <ctype.h>
#include "rpi_dma_utils.h"

// Number of DMA channels (excluding chan 15)
#define DMA_CHAN_COUNT  15

extern MEM_MAP dma_regs;

char used[100];

int main(int argc, char *argv[])
{
    int n, verbose=0;

    if (argc>1 && argv[1][0]=='-' && toupper(argv[1][1])=='V')
        verbose = 1;
    map_periph(&dma_regs, (void *)DMA_BASE, PAGE_SIZE);
    for (n=0; n<DMA_CHAN_COUNT; n++)
    {
        if (verbose)
        {
            printf("Chan %u\n", n);
            disp_dma(n);
        }
        if (*REG32(dma_regs, DMA_REG(n, DMA_SRCE_AD)) ||
            *REG32(dma_regs, DMA_REG(n, DMA_DEST_AD)))
            sprintf(&used[strlen(used)], " %u", n);
    }
    printf("DMA channels in use:%s\n", used);
    unmap_periph_mem(&dma_regs);
}

// Catastrophic failure in initial setup
void fail(char *s)
{
    printf(s);
    exit(1);
}

// EOF
